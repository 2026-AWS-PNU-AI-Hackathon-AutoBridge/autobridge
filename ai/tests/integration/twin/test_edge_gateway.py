"""게이트웨이 — 가상 미터(실제 소켓) · moto(S3 · DynamoDB)로 config → 폴링 → Telemetry."""

import copy
import json
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import boto3
import pytest
from moto import mock_aws
from pymodbus.client import ModbusTcpClient
from tests.support import EnvSettings, ddb_resource

from autobridge_ai.contracts.message_models import CommandReported, Telemetry
from autobridge_ai.edge import gateway as edge_gw
from autobridge_ai.edge import publish as edge_pub
from autobridge_ai.edge import shadows as edge_sh
from autobridge_ai.meter.main import MeterServer
from autobridge_ai.twin.meter_model import MeterModel
from autobridge_ai.twin.run_twin_test import CORE_POINTS

FIXTURE = Path(__file__).resolve().parents[2] / "fixtures" / "profile_gimac1000.json"
DEVICE = "dev_01JD3S1A2B3C4D5E6F7G8H9J0K"
KEY = "profiles/prof_lselectric_gimac1000/v1/profile.json"
NOW = datetime(2026, 11, 21, 5, 3, 1, tzinfo=UTC)


def make_point(point_id: str, fc: int, register: int, address: int, access="read") -> dict:
    point = copy.deepcopy(json.loads(FIXTURE.read_text(encoding="utf-8"))["points"][0])
    point.update(pointId=point_id, access=access, range=[-1e12, 1e12])
    point["source"].update(fc=fc, register=register, address=address)
    return point


def gimac_profile() -> dict:
    """GIMAC fixture의 핵심 4개 + pf · freq (가상 미터가 내는 칸만)."""
    profile = json.loads(FIXTURE.read_text(encoding="utf-8"))
    profile["readBlocks"] = [[0, 44], [520, 16]]
    profile["points"] = [p for p in profile["points"] if p["pointId"] in CORE_POINTS]
    profile["points"] += [make_point("pf_total", 4, 30023, 22), make_point("freq", 4, 30031, 30)]
    return profile


@pytest.fixture
def aws(clean_env):
    for key in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"):
        clean_env.setenv(key, "testing")
    with mock_aws():
        settings = EnvSettings()
        s3 = boto3.client("s3", region_name=settings.aws_region)
        s3.create_bucket(
            Bucket=settings.bucket,
            CreateBucketConfiguration={"LocationConstraint": settings.aws_region},
        )
        dynamodb = ddb_resource(region_name=settings.aws_region)
        dynamodb.create_table(
            TableName=settings.table("telemetry"),
            KeySchema=[
                {"AttributeName": "deviceId", "KeyType": "HASH"},
                {"AttributeName": "tsMs", "KeyType": "RANGE"},
            ],
            AttributeDefinitions=[
                {"AttributeName": "deviceId", "AttributeType": "S"},
                {"AttributeName": "tsMs", "AttributeType": "N"},
            ],
            BillingMode="PAY_PER_REQUEST",
        )
        dynamodb.create_table(
            TableName=settings.table("devices"),
            KeySchema=[{"AttributeName": "deviceId", "KeyType": "HASH"}],
            AttributeDefinitions=[
                {"AttributeName": "deviceId", "AttributeType": "S"},
                {"AttributeName": "site", "AttributeType": "S"},
            ],
            GlobalSecondaryIndexes=[
                {
                    "IndexName": "bySite",
                    "KeySchema": [{"AttributeName": "site", "KeyType": "HASH"}],
                    "Projection": {"ProjectionType": "ALL"},
                }
            ],
            BillingMode="PAY_PER_REQUEST",
        )
        yield settings, s3, dynamodb


@pytest.fixture
def gateway(aws, free_port):
    settings, s3, _ = aws
    profile = gimac_profile()
    s3.put_object(Bucket=settings.bucket, Key=KEY, Body=json.dumps(profile).encode())
    gw = edge_gw.build_gateway(settings)
    gw.clock = lambda: NOW
    connection = profile["connection"] | {"host": "127.0.0.1", "port": free_port}
    desired = {"profileId": profile["profileId"], "profileVersion": 1, "s3Key": KEY}
    gw.shadows.update(
        edge_sh.thing(DEVICE), "config", {"desired": desired | {"connection": connection}}
    )
    model = MeterModel(volt=221.5, alarms={"pf": True, "freq": False, "thd": True})
    with MeterServer(model, port=free_port):
        yield gw, model


def test_config_poll_telemetry_written_to_dynamodb(aws, gateway):
    settings, _, dynamodb = aws
    gw, model = gateway
    assert gw.device_ids() == {DEVICE}  # 로컬 Shadow에 config가 들어온 설비
    gw.step(DEVICE)
    config = gw.shadows.get(edge_sh.thing(DEVICE), "config")
    assert config["reported"] == config["desired"]
    item = dynamodb.Table(settings.table("telemetry")).get_item(
        Key={"deviceId": DEVICE, "tsMs": int(NOW.timestamp() * 1000)}
    )["Item"]
    assert item.pop("ttl") == int(NOW.timestamp()) + 86400
    telemetry = json.loads(json.dumps(item, default=float))
    parsed = Telemetry.model_validate(telemetry).model_dump(by_alias=True, mode="json")
    assert parsed == telemetry  # 스키마 통과 · 계약 밖 칸 없음
    assert telemetry["volt"] == pytest.approx(221.5, abs=1e-3)
    assert telemetry["powerKw"] == pytest.approx(model.power_w / 1000, rel=1e-5)
    assert telemetry["pf"] == pytest.approx(0.95, abs=1e-6)
    assert telemetry["freqHz"] == pytest.approx(60.0)
    assert telemetry["alarms"] == {"pf": True, "freq": False, "thd": True}
    assert (telemetry["status"], telemetry["ts"]) == ("ok", "2026-11-21T05:03:01Z")
    gw.step(DEVICE)  # 같은 tsMs는 다시 쓰지 않음 (attribute_not_exists)


def test_missing_point_marks_status_and_offline_skips(gateway):
    gw, _ = gateway
    device = gw.sync_config(DEVICE)
    device.profile = {**device.profile, "points": device.profile["points"][:4]}
    assert gw.poll(device)["status"] == "out_of_range"  # pf · freq 없음
    device.client.close()
    device.client = ModbusTcpClient("127.0.0.1", port=1, timeout=0.2, retries=0)  # 모두 실패
    assert gw.poll(device) is None


def test_write_points_not_polled(gateway):
    gw, _ = gateway
    device = gw.sync_config(DEVICE)
    coil = make_point("max_demand_w_reset", 5, 1101, 1100, access="write")
    device.profile = {**device.profile, "points": [*device.profile["points"], coil]}
    calls = []
    read = device.read
    device.read = lambda fc, address, count: calls.append((fc, address)) or read(fc, address, count)
    assert gw.poll(device)["status"] == "ok"
    assert all(address != 1100 and fc != 5 for fc, address in calls)  # 코일 칸은 읽지 않음


def ex_profile(device) -> None:
    """EX 전용 포인트(30049 A상 유효전력)와, 기본 모델이면 통째로 거절되는 묶음 [0, 66]."""
    point = make_point("power_active_a", 4, 30049, 48) | {"requires": {"model": "EX"}}
    device.profile = {**device.profile, "readBlocks": [[0, 66], [520, 16]]}
    device.profile["points"] = [*device.profile["points"], point]


def test_ex_only_point_skipped_on_basic_model(gateway):
    gw, model = gateway
    model.ex_model = False
    device = gw.sync_config(DEVICE)
    ex_profile(device)
    calls = []
    read = device.read
    device.read = lambda fc, a, n: calls.append((fc, a, n)) or read(fc, a, n)
    telemetry = gw.poll(device)
    assert not [c for c in calls if c[0] == 4 and c[1] < 50 and c[1] + c[2] > 48]  # EX 칸 안 읽음
    assert (4, 0, 34) in calls  # [0, 66] → 남은 포인트 범위 [0, 34]
    assert device.model == "basic"
    assert "power_active_a" not in {p["pointId"] for p in gw.supported(device)["points"]}
    assert telemetry["status"] == "ok"  # 폴링은 실패하지 않음
    assert telemetry["volt"] == pytest.approx(221.5, abs=1e-3)


def test_ex_only_point_read_on_ex_model_and_unknown_model(gateway):
    gw, _ = gateway
    device = gw.sync_config(DEVICE)
    ex_profile(device)
    assert "power_active_a" in {p["pointId"] for p in gw.supported(device)["points"]}
    assert device.model == "EX"
    device.model = None
    device.client.close()
    device.client = ModbusTcpClient("127.0.0.1", port=1, timeout=0.2, retries=0)
    assert "power_active_a" not in {p["pointId"] for p in gw.supported(device)["points"]}


def test_config_desired_shape_checked(gateway):
    gw, _ = gateway
    name = edge_sh.thing(DEVICE)
    desired = gw.shadows.desired(name, "config")
    gw.shadows.update(name, "config", {"desired": {k: desired[k] for k in ("profileId", "s3Key")}})
    assert gw.sync_config(DEVICE) is None  # 형식이 틀리면 적용하지 않음
    bad = desired | {"connection": desired["connection"] | {"transport": "serial"}}
    gw.shadows.update(name, "config", {"desired": bad})
    assert gw.sync_config(DEVICE) is None


def test_non_tcp_config_rejected_before_apply(gateway):
    gw, _ = gateway
    name = edge_sh.thing(DEVICE)
    device = gw.sync_config(DEVICE)
    applied = gw.shadows.get(name, "config")["reported"]
    for transport, extra in (
        ("modbus_rtu", {"host": None, "port": None, "baud": 9600, "parity": "even"}),
        ("bacnet_ip", {"slaveId": None, "deviceInstance": 1001}),
    ):
        desired = applied | {"connection": applied["connection"] | extra | {"transport": transport}}
        gw.shadows.update(name, "config", {"desired": desired})
        assert gw.sync_config(DEVICE) is device  # 기존 연결 그대로
        assert gw.shadows.get(name, "config")["reported"] == applied  # reported도 그대로


def test_iot_shaped_config_without_null_fields_applied(gateway):
    """IoT Shadow는 null 칸을 지움 — baud · parity · deviceInstance가 빠진 desired로도 적용."""
    gw, _ = gateway
    name = edge_sh.thing(DEVICE)
    desired = gw.shadows.desired(name, "config")
    assert {"baud", "parity", "deviceInstance"}.isdisjoint(desired["connection"])
    gw.shadows = edge_sh.Shadows()  # 새 사본에 IoT 모양 그대로
    gw.shadows.update(name, "config", {"desired": desired})
    device = gw.sync_config(DEVICE)
    assert device is not None and device.profile["profileId"] == desired["profileId"]
    assert device.config["connection"]["baud"] is None
    assert gw.shadows.get(name, "config")["reported"] == desired  # null은 reported에서도 지워짐
    assert gw.poll(device)["status"] == "ok"


def test_bad_config_keeps_current(gateway):
    gw, _ = gateway
    name = edge_sh.thing(DEVICE)
    device = gw.sync_config(DEVICE)
    desired = gw.shadows.desired(name, "config")
    gw.shadows.update(name, "config", {"desired": desired | {"s3Key": "profiles/none.json"}})
    assert gw.sync_config(DEVICE) is device


class FakeMqtt:
    def __init__(self) -> None:
        self.published: list[tuple[str, str]] = []
        self.callbacks: dict[str, Callable[..., Any]] = {}
        self.subscribed: list[str] = []

    def subscribe(self, topic: str, qos: Any, callback: Callable[..., Any]) -> tuple[Any, int]:
        self.callbacks[topic] = callback
        self.subscribed.append(topic)

        class Done:
            def result(self, timeout):
                return None

        return Done(), 1

    def publish(self, topic, payload, qos):
        self.published.append((topic, payload))


class FlakyMqtt(FakeMqtt):
    """첫 구독 하나만 실패(시간 초과)하는 연결."""

    def __init__(self) -> None:
        super().__init__()
        self.failures = 1

    def subscribe(self, topic: str, qos: Any, callback: Callable[..., Any]) -> tuple[Any, int]:
        done, packet = super().subscribe(topic, qos, callback)
        if self.failures:
            self.failures -= 1

            class Timeout:
                def result(self, timeout):
                    raise TimeoutError("SUBACK 없음")

            return Timeout(), packet
        return done, packet


def test_iot_watch_retries_after_failed_subscribe():
    conn = FlakyMqtt()
    shadows, name = edge_sh.IotShadows(conn), edge_sh.thing(DEVICE)
    base = f"$aws/things/{name}/shadow/name/config"
    shadows.watch(name, "config")  # 실패 — 등록하지 않음
    assert conn.published == []
    shadows.watch(name, "config")  # 다음 호출에서 다시 — 성공
    assert set(conn.callbacks) == {f"{base}/update/documents", f"{base}/get/accepted"}
    assert conn.published == [(f"{base}/get", "{}")]
    shadows.watch(name, "config")  # 성공한 뒤에는 다시 구독하지 않음
    assert conn.published == [(f"{base}/get", "{}")]
    conn.callbacks[f"{base}/get/accepted"](base, json.dumps({"state": {"desired": {"a": 1}}}))
    assert shadows.desired(name, "config") == {"a": 1}


def test_iot_shadow_and_mqtt_telemetry_topics():
    conn = FakeMqtt()
    shadows, name = edge_sh.IotShadows(conn), edge_sh.thing(DEVICE)
    shadows.watch(name, "config")
    shadows.watch(name, "config")  # 한 번만 구독
    base = f"$aws/things/{name}/shadow/name/config"
    assert set(conn.callbacks) == {f"{base}/update/documents", f"{base}/get/accepted"}
    assert conn.published == [(f"{base}/get", "{}")]
    conn.callbacks[f"{base}/get/accepted"](base, json.dumps({"state": {"desired": {"a": 1}}}))
    assert shadows.desired(name, "config") == {"a": 1}
    doc = {"current": {"state": {"desired": {"a": 2}, "reported": {"a": 1}}}}
    conn.callbacks[f"{base}/update/documents"](base, json.dumps(doc).encode())
    assert shadows.get(name, "config") == {"desired": {"a": 2}, "reported": {"a": 1}}
    gone = {"current": {"state": {"reported": {"a": 1}}}}  # desired 삭제
    conn.callbacks[f"{base}/update/documents"](base, json.dumps(gone).encode())
    assert shadows.get(name, "config") == {"desired": None, "reported": {"a": 1}}
    conn.callbacks[f"{base}/get/accepted"](base, json.dumps({"state": {"desired": {"a": 3}}}))
    assert shadows.get(name, "config") == {"desired": {"a": 3}, "reported": None}  # reported 삭제
    shadows.report(name, "config", {"a": 2})
    assert conn.published[-1] == (f"{base}/update", '{"state": {"reported": {"a": 2}}}')
    assert shadows.get(name, "config")["reported"] is None  # Shadow가 확인하기 전에는 그대로

    def broken(topic, payload, qos):
        raise ConnectionError("끊김")

    conn.publish = broken
    shadows.report(name, "config", {"a": 4})  # 발행 실패는 예외 없이 로그만
    conn.publish = FakeMqtt.publish.__get__(conn)
    edge_pub.MqttTelemetry(conn, "main").publish({"deviceId": DEVICE, "tsMs": 1})
    assert conn.published[-1][0] == f"autobridge/main/{DEVICE}/telemetry"


def test_build_gateway_iot_mode(aws, monkeypatch):
    settings = aws[0].model_copy(update={"iot_mode": "aws", "iot_endpoint": "example-ats.iot"})
    conn = FakeMqtt()
    hooks = []
    monkeypatch.setattr(
        edge_gw, "connect_mqtt", lambda s, on_resumed: hooks.append(on_resumed) or conn
    )
    gw = edge_gw.build_gateway(settings)
    assert isinstance(gw.shadows, edge_sh.IotShadows)
    assert isinstance(gw.publisher, edge_pub.MqttTelemetry)
    assert gw.sync_config(DEVICE) is None  # get/accepted 전에는 적용할 config 없음
    assert conn.published[0][0].endswith(f"{edge_sh.thing(DEVICE)}/shadow/name/config/get")
    hooks[0]().join(5)  # 다시 연결 콜백 → resume
    assert conn.published[-1][0].endswith(f"{edge_sh.thing(DEVICE)}/shadow/name/config/get")


def test_iot_resume_resubscribes_and_gets_missed_desired():
    conn = FakeMqtt()
    shadows, name = edge_sh.IotShadows(conn), edge_sh.thing(DEVICE)
    for shadow in ("config", "command"):
        shadows.watch(name, shadow)
    conn.subscribed.clear()
    conn.published.clear()
    shadows.resume().join(5)  # 새 세션 — 서버가 구독을 잊음
    topics = [f"$aws/things/{name}/shadow/name/{n}" for n in ("command", "config")]
    assert sorted(conn.subscribed) == sorted(
        f"{t}/{op}" for t in topics for op in ("update/documents", "get/accepted")
    )
    assert conn.published == [(f"{t}/get", "{}") for t in topics]
    base = topics[1]  # 끊긴 동안 바뀐 config desired가 get/accepted로 들어옴
    conn.callbacks[f"{base}/get/accepted"](base, json.dumps({"state": {"desired": {"v": 2}}}))
    assert shadows.desired(name, "config") == {"v": 2}


def test_connect_mqtt_calls_resume_only_for_new_session(monkeypatch):
    from awsiot import mqtt_connection_builder

    built = {}

    class Conn:
        def connect(self):
            return type("Done", (), {"result": lambda self, timeout: None})()

    def fake_builder(**kwargs):
        built.update(kwargs)
        return Conn()

    monkeypatch.setattr(
        mqtt_connection_builder, "websockets_with_default_aws_signing", fake_builder
    )
    calls = []
    settings = EnvSettings(iot_mode="aws", iot_endpoint="example-ats.iot")
    edge_sh.connect_mqtt(settings, on_resumed=lambda: calls.append(1))
    resumed = built["on_connection_resumed"]
    resumed(connection=None, return_code=0, session_present=True)  # 세션 그대로 — 구독 남음
    resumed(connection=None, return_code=0, session_present=False)  # 새 세션 — 다시 구독
    assert (calls, built["clean_session"]) == ([1], True)


REQUEST = {
    "requestId": "cr_01JD3V0A2B3C4D5E6F7G8H9J0K",
    "command": {
        "name": "MAX DEMAND W RESET",
        "register": 1101,
        "address": 1100,
        "fc": 5,
        "value": 65280,
    },
}


def max_demand_point() -> dict:
    """사전 max_demand_w — 매뉴얼 30147번(W)을 화면 단위 kW로 (게이트웨이가 다시 W로 알림)."""
    point = make_point("max_demand_w", 4, 30147, 146)
    point.update(unit="kW", transform={**point["transform"], "expr": "raw * 0.001"})
    return point


def with_write_points(device) -> None:
    device.profile["points"] += [
        max_demand_point(),
        make_point("max_demand_w_reset", 5, 1101, 1100, access="write"),
        make_point("wh_reset", 5, 1, 0, access="write"),
    ]


def command(gw, desired: dict) -> dict | None:
    gw.shadows.update(edge_sh.thing(DEVICE), "command", {"desired": desired})
    return gw.run_command(gw.sync_config(DEVICE))


def test_command_write_readback_reported(gateway):
    gw, model = gateway
    with_write_points(gw.sync_config(DEVICE))
    reported = command(gw, REQUEST)
    assert CommandReported.model_validate(reported).model_dump(by_alias=True, mode="json") == (
        reported
    )
    assert reported == {
        "requestId": REQUEST["requestId"],
        "result": "written",
        "readback": {"maxDemandW": 0},
        "at": "2026-11-21T05:03:01Z",
    }
    assert model.writes == ["MAX_DEMAND_W_RESET"]
    assert gw.shadows.get(edge_sh.thing(DEVICE), "command")["reported"] == reported
    model.max_demand_w = 5000.0
    assert gw.run_command(gw.sync_config(DEVICE)) is None  # 같은 requestId는 한 번만
    assert model.writes == ["MAX_DEMAND_W_RESET"]


def test_command_read_only_profile_and_blocked_not_written(gateway):
    gw, model = gateway
    reported = command(gw, REQUEST)  # 쓰기 포인트 없는 프로파일 — 읽기 전용
    assert (reported["result"], reported["readback"]) == ("failed", {"maxDemandW": -1})
    with_write_points(gw.sync_config(DEVICE))
    wh_reset = {"name": "WH_RESET", "register": 1, "address": 0, "fc": 5, "value": 65280}
    reported = command(gw, {"requestId": "cr_2", "command": wh_reset})  # 차단 목록
    assert (reported["result"], reported["readback"]) == ("failed", {"maxDemandW": 82000})
    renamed = wh_reset | {"name": "MAX DEMAND W RESET"}  # 이름만 바꿔도 칸으로 차단
    assert command(gw, {"requestId": "cr_2b", "command": renamed})["result"] == "failed"
    device = gw.sync_config(DEVICE)
    device.profile["points"][-1]["pointId"] = "coil_0"  # 포인트 이름도 바꾸면 칸 주소로 차단
    assert command(gw, {"requestId": "cr_2c", "command": renamed})["result"] == "failed"
    off = REQUEST["command"] | {"value": 0}
    assert command(gw, {"requestId": "cr_3", "command": off})["result"] == "failed"
    assert model.writes == []
    assert command(gw, {"requestId": "cr_4"}) is None  # 형식 오류는 실행하지 않음


def test_poll_and_command_with_write_points(gateway):
    gw, model = gateway
    device = gw.sync_config(DEVICE)
    with_write_points(device)
    calls = []
    read = device.read
    device.read = lambda fc, address, count: calls.append((fc, address)) or read(fc, address, count)
    assert gw.poll(device)["status"] == "ok"  # 쓰기 포인트(코일 0 · 1100)는 읽지 않음
    assert not {address for _, address in calls} & {1100}
    assert command(gw, REQUEST)["result"] == "written"
    assert model.writes == ["MAX_DEMAND_W_RESET"]
    assert gw.poll(device)["status"] == "ok"


def test_readback_point_unsupported_on_basic_model_is_failed(gateway):
    gw, model = gateway
    model.ex_model = False
    device = gw.sync_config(DEVICE)
    with_write_points(device)
    for p in device.profile["points"]:
        if p["pointId"] == "max_demand_w":
            p["requires"] = {"model": "EX"}
    calls = []
    read = device.read
    device.read = lambda fc, a, n: calls.append((fc, a, n)) or read(fc, a, n)
    reported = command(gw, REQUEST)
    assert model.writes == ["MAX_DEMAND_W_RESET"]
    assert (reported["result"], reported["readback"]) == ("failed", {"maxDemandW": -1})
    assert not [c for c in calls if c[1] <= 146 < c[1] + c[2]]  # 미지원 칸은 읽지 않음


def test_cancelled_command_not_executed(gateway):
    gw, model = gateway
    device = gw.sync_config(DEVICE)
    with_write_points(device)
    conn, name = FakeMqtt(), edge_sh.thing(DEVICE)
    gw.shadows = edge_sh.IotShadows(conn)
    base = f"$aws/things/{name}/shadow/name/command"
    gw.shadows.watch(name, "command")
    doc = {"current": {"state": {"desired": REQUEST, "reported": None}}}
    conn.callbacks[f"{base}/update/documents"](base, json.dumps(doc).encode())
    cancelled = {"current": {"state": {}}}  # Spring이 desired를 지움
    conn.callbacks[f"{base}/update/documents"](base, json.dumps(cancelled).encode())
    assert gw.run_command(device) is None
    conn.callbacks[f"{base}/get/accepted"](base, json.dumps({"state": {"desired": REQUEST}}))
    conn.callbacks[f"{base}/get/accepted"](base, json.dumps({"state": {}}))  # get으로도 삭제 반영
    assert gw.run_command(device) is None
    assert model.writes == []


def test_command_result_resent_until_shadow_confirms(gateway, monkeypatch):
    gw, model = gateway
    device = gw.sync_config(DEVICE)
    with_write_points(device)
    monkeypatch.setattr(edge_gw, "RESEND_S", 0.0)
    conn, name = FakeMqtt(), edge_sh.thing(DEVICE)
    base = f"$aws/things/{name}/shadow/name/command"
    publish = conn.publish
    failures = [ConnectionError("끊김")]

    def flaky(topic, payload, qos):  # reported 첫 발행만 실패
        if topic == f"{base}/update" and failures:
            raise failures.pop()
        publish(topic, payload, qos)

    conn.publish = flaky
    gw.shadows = edge_sh.IotShadows(conn)
    gw.shadows.watch(name, "command")
    documents = conn.callbacks[f"{base}/update/documents"]
    documents(base, json.dumps({"current": {"state": {"desired": REQUEST}}}).encode())
    out = gw.run_command(device)  # FC05 실행 · 첫 발행 실패
    assert (out["result"], model.writes) == ("written", ["MAX_DEMAND_W_RESET"])
    assert gw.shadows.get(name, "command")["reported"] is None  # 확인 전에는 전달 완료 아님
    model.max_demand_w = 5000.0
    assert gw.run_command(device) is None  # 같은 결과를 다시 보냄 (다시 쓰거나 읽지 않음)
    sent = [p for p in conn.published if p[0] == f"{base}/update"]
    assert sent == [(f"{base}/update", json.dumps({"state": {"reported": out}}))]
    state = {"desired": REQUEST, "reported": out}  # AWS Shadow가 reported를 확인
    documents(base, json.dumps({"current": {"state": state}}).encode())
    assert gw.run_command(device) is None
    assert device.pending is None
    assert len([p for p in conn.published if p[0] == f"{base}/update"]) == 1  # 더 보내지 않음
    assert model.writes == ["MAX_DEMAND_W_RESET"]  # FC05는 한 번만


def test_command_written_but_no_readback_is_failed(gateway):
    gw, model = gateway
    device = gw.sync_config(DEVICE)
    with_write_points(device)
    device.profile["points"] = [
        p for p in device.profile["points"] if p["pointId"] != "max_demand_w"
    ]
    reported = command(gw, REQUEST)
    assert model.writes == ["MAX_DEMAND_W_RESET"]  # 썼지만
    assert (reported["result"], reported["readback"]) == ("failed", {"maxDemandW": -1})


def test_alarm_read_failure_skips_telemetry(aws, gateway):
    settings, _, dynamodb = aws
    gw, model = gateway
    device = gw.sync_config(DEVICE)
    read = device.read

    def no_alarm(fc, address, count):
        if fc == 4 and address <= 526 < address + count:  # 30527 경보 칸만 실패
            raise edge_gw.ReadError(2)
        return read(fc, address, count)

    device.read = no_alarm
    assert gw.poll(device) is None  # 측정값은 읽었지만 경보를 모름 — 보내지 않음
    assert dynamodb.Table(settings.table("telemetry")).scan()["Items"] == []
    device.read = read
    model.alarms = dict.fromkeys(("pf", "freq", "thd"), False)  # 경보 값 0을 정상으로 읽음
    telemetry = gw.poll(device)
    assert (telemetry["status"], telemetry["alarms"]) == ("ok", model.alarms)
    assert len(dynamodb.Table(settings.table("telemetry")).scan()["Items"]) == 1


def test_site_devices_reads_every_page():
    class PagedTable:
        def __init__(self) -> None:
            self.starts = []

        def query(self, **kwargs):
            self.starts.append(kwargs.get("ExclusiveStartKey"))
            pages = {None: (["d1", "d2"], "k1"), "k1": (["d3"], "k2"), "k2": (["d4"], None)}
            ids, nxt = pages[kwargs.get("ExclusiveStartKey", {}).get("deviceId")]
            page = {"Items": [{"deviceId": i, "site": "main"} for i in ids]}
            return page | ({"LastEvaluatedKey": {"deviceId": nxt}} if nxt else {})

    table = PagedTable()
    assert edge_gw.site_devices(table, edge_sh.Shadows(), "main")() == {"d1", "d2", "d3", "d4"}
    assert table.starts == [None, {"deviceId": "k1"}, {"deviceId": "k2"}]


def test_command_not_executed_twice_after_restart(gateway):
    """쓰기를 시작한 뒤 결과를 알리기 전에 게이트웨이가 다시 뜸 — 실행 기록에 있으면 다시 쓰지 않고 failed로 알림."""
    gw, model = gateway
    with_write_points(gw.sync_config(DEVICE))
    gw.journal.add(REQUEST["requestId"])  # 앞 프로세스가 쓰기 직전에 남긴 기록
    reported = command(gw, REQUEST)
    assert (reported["result"], model.writes) == ("failed", [])


def test_old_command_expires(gateway, monkeypatch):
    """게이트웨이가 꺼져 있던 사이 승인된 명령 — desired를 쓴 지 COMMAND_TTL_S가 지났으면 쓰지 않음."""
    gw, model = gateway
    with_write_points(gw.sync_config(DEVICE))
    name = edge_sh.thing(DEVICE)
    old = time.time() - edge_gw.COMMAND_TTL_S - 1
    gw.shadows.update(name, "command", {"desired": REQUEST}, desired_at=old)
    reported = gw.run_command(gw.sync_config(DEVICE))
    assert (reported["result"], model.writes) == ("failed", [])


def test_journal_survives_restart(tmp_path):
    path = tmp_path / "commands.json"
    edge_gw.CommandJournal(path).add("cr_1")
    assert "cr_1" in edge_gw.CommandJournal(path) and "cr_2" not in edge_gw.CommandJournal(path)


def test_old_shadow_document_ignored():
    """QoS1 재전송 · 순서 뒤바뀜으로 온 옛 문서(version이 작음)는 사본을 덮지 않음. 메타데이터 시각을 씀."""
    conn, name = FakeMqtt(), edge_sh.thing(DEVICE)
    shadows = edge_sh.IotShadows(conn)
    shadows.watch(name, "command")
    base = f"$aws/things/{name}/shadow/name/command"
    meta = {"desired": {"requestId": {"timestamp": 1_700_000_000}}}
    new = {"current": {"version": 5, "state": {"desired": REQUEST}, "metadata": meta}}
    old = {"current": {"version": 4, "state": {}}}
    conn.callbacks[f"{base}/update/documents"](base, json.dumps(new).encode())
    conn.callbacks[f"{base}/update/documents"](base, json.dumps(old).encode())
    assert shadows.desired(name, "command") == REQUEST
    assert shadows.desired_at(name, "command") == 1_700_000_000
