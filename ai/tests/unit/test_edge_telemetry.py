"""게이트웨이 Telemetry 만들기 · 로컬 저장 · Shadow 사본 (AWS 없이)."""

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest
from botocore.exceptions import ClientError
from pydantic import ValidationError

from autobridge_ai.contracts.message_models import Telemetry
from autobridge_ai.edge import gateway as edge_gw
from autobridge_ai.edge import publish as edge_pub
from autobridge_ai.edge import shadows as edge_sh
from autobridge_ai.twin.adapter import PointRead
from autobridge_ai.twin.run_twin_test import CORE_POINTS

GIMAC = json.loads(
    (Path(__file__).resolve().parents[1] / "fixtures" / "profile_gimac1000.json").read_text("utf-8")
)
PROFILE = {**GIMAC, "points": [p for p in GIMAC["points"] if p["pointId"] in CORE_POINTS]}
NOW = datetime(2026, 11, 21, 5, 3, 1, tzinfo=UTC)


def reads(**values: float) -> dict[str, PointRead]:
    return {k: PointRead(k, v, v) for k, v in values.items()}


def test_build_telemetry_schema_status_alarms():
    got = reads(volt_avg=220.9, curr_avg=12.9, power_active_total=2.71, energy_active_import=1285.0)
    telemetry = edge_gw.build_telemetry("dev_1", PROFILE, got, 1 << 4, NOW)
    assert Telemetry.model_validate(telemetry).model_dump(by_alias=True, mode="json") == telemetry
    assert telemetry["ts"] == "2026-11-21T05:03:01Z"
    assert telemetry["tsMs"] == int(NOW.timestamp() * 1000)
    assert telemetry["alarms"] == {"pf": False, "freq": True, "thd": False}
    assert (telemetry["status"], telemetry["pf"]) == ("out_of_range", 0.0)  # pf · freq 없음
    assert (
        edge_gw.build_telemetry(
            "dev_1", PROFILE, {"volt_avg": PointRead("volt_avg", error="x")}, 0, NOW
        )
        is None
    )


def test_alarm_register_unread_skips_but_zero_is_published():
    got = reads(volt_avg=220.9, curr_avg=12.9, power_active_total=2.71, energy_active_import=1285.0)
    assert edge_gw.build_telemetry("dev_1", PROFILE, got, None, NOW) is None  # 경보 칸 못 읽음
    telemetry = edge_gw.build_telemetry("dev_1", PROFILE, got, 0, NOW)  # 경보 0을 읽음 — 정상
    assert telemetry["alarms"] == {"pf": False, "freq": False, "thd": False}


def test_point_without_range_is_published():
    profile = json.loads(json.dumps(PROFILE))
    for point in profile["points"]:
        point["range"] = []  # 범위 없음 → 검사를 건너뜀
    got = reads(volt_avg=1e9, curr_avg=-5.0, power_active_total=2.71, energy_active_import=1.0)
    got |= reads(pf_total=0.95, freq=60.0)
    telemetry = edge_gw.build_telemetry("dev_1", profile, got, 0, NOW)
    assert (telemetry["status"], telemetry["volt"]) == ("ok", 1e9)


class FakeTable:
    def __init__(self, code: str | None = None) -> None:
        self.items, self.code = [], code

    def put_item(self, Item, ConditionExpression):  # noqa: N803 — boto3 이름
        if self.code:
            raise ClientError({"Error": {"Code": self.code}}, "PutItem")
        self.items.append((Item, ConditionExpression))


def test_dynamo_telemetry_ttl_and_conditional_put():
    table, message = FakeTable(), {"deviceId": "d", "tsMs": 1763701381000, "volt": 220.9}
    edge_pub.DynamoTelemetry(table).publish(message)
    item, condition = table.items[0]
    assert (item["ttl"], str(item["volt"]), condition) == (
        1763787781,
        "220.9",
        "attribute_not_exists(tsMs)",
    )
    edge_pub.DynamoTelemetry(FakeTable("ConditionalCheckFailedException")).publish(
        message
    )  # 중복은 무시
    with pytest.raises(ClientError):
        edge_pub.DynamoTelemetry(FakeTable("ValidationException")).publish(message)


def test_shadows_copy():
    shadows, name = edge_sh.Shadows(), edge_sh.thing("dev_1")
    assert shadows.get(name, "config") == {"desired": None, "reported": None}
    shadows.update(name, "config", {"desired": {"a": 1}, "other": 2})
    shadows.report(name, "config", {"a": 1})
    assert shadows.get(name, "config") == {"desired": {"a": 1}, "reported": {"a": 1}}
    assert (shadows.desired(name, "config"), shadows.things()) == ({"a": 1}, {name})


def test_file_shadows_survive_gateway_restart(tmp_path):
    """로컬 Shadow를 파일에 남겨 게이트웨이를 다시 띄워도 승인된 설비의 config가 남음 (IoT Shadow처럼)."""
    path, name = tmp_path / "shadows.json", edge_sh.thing("dev_1")
    first = edge_sh.FileShadows(path)
    first.update(name, "config", {"desired": {"profileId": "p", "x": None}})
    first.update(edge_sh.thing("dev_2"), "twin", {"desired": {"volt": 230.0}})
    first.report(name, "config", {"profileId": "p"})
    again = edge_sh.FileShadows(path)
    assert again.get(name, "config") == {
        "desired": {"profileId": "p"},
        "reported": {"profileId": "p"},
    }
    assert again.things() == {name, edge_sh.thing("dev_2")}
    assert [i["version"] for i in again.items("twin")] == [2]
    again.update(edge_sh.thing("dev_3"), "twin", {"desired": {"volt": 1.0}})
    assert max(i["version"] for i in again.items("twin")) == 3  # 버전은 이어서 셈
    path.write_text("not json")
    assert edge_sh.FileShadows(path).things() == set()  # 깨진 파일이면 빈 상태로 시작


def test_local_alert_runs_alert_handler_only_for_alarms():
    """로컬 발행 뒤 IoT 규칙 대신 경보 처리 — 경보 비트 · 범위 벗어남만, 처리 실패는 폴링을 멈추지 않음."""
    import threading

    published, handled, done = [], [], threading.Event()

    class Publisher:
        def publish(self, t):
            published.append(t)

    def handle(t):
        handled.append(t["deviceId"])
        done.set()
        raise RuntimeError("Agent 실패")  # 로그만 남김

    quiet = {"pf": False, "freq": False, "thd": False}
    alert = edge_pub.LocalAlert(Publisher(), handle)
    alert.publish({"deviceId": "ok", "alarms": quiet, "status": "ok"})
    alert.publish({"deviceId": "range", "alarms": quiet, "status": "out_of_range"})
    assert done.wait(5)
    done.clear()
    for _ in range(50):  # 앞 처리가 끝나 잠금이 풀릴 때까지
        if alert._busy.acquire(blocking=False):
            alert._busy.release()
            break
        threading.Event().wait(0.02)
    alert.publish({"deviceId": "pf", "alarms": quiet | {"pf": True}, "status": "ok"})
    assert done.wait(5)
    assert [t["deviceId"] for t in published] == ["ok", "range", "pf"]
    assert handled == ["range", "pf"]


def test_shadow_config_desired_shape():
    desired = {
        "profileId": "prof_lselectric_gimac1000",
        "profileVersion": 1,
        "s3Key": "profiles/prof_lselectric_gimac1000/v1/profile.json",
        "connection": PROFILE["connection"],
    }
    parsed = edge_gw.ShadowConfigDesired.model_validate(desired)
    assert parsed.model_dump(by_alias=True) == desired
    bad = desired | {"connection": PROFILE["connection"] | {"transport": "serial"}}
    with pytest.raises(ValidationError):
        edge_gw.ShadowConfigDesired.model_validate(bad)


def test_config_desired_without_null_fields_as_iot_sends():
    """IoT Shadow는 null 칸을 지움 — baud · parity · deviceInstance가 빠진 desired도 통과."""
    conn = {k: v for k, v in PROFILE["connection"].items() if v is not None}
    assert set(PROFILE["connection"]) - set(conn) == {"baud", "parity", "deviceInstance"}
    desired = {"profileId": "p", "profileVersion": 1, "s3Key": "k", "connection": conn}
    dumped = edge_gw.ShadowConfigDesired.model_validate(desired).model_dump(by_alias=True)
    assert dumped["connection"] == PROFILE["connection"]  # 빠진 칸은 None


def test_local_shadow_drops_null_fields_like_iot():
    shadows, name = edge_sh.Shadows(), edge_sh.thing("dev_1")
    doc = shadows.update(name, "config", {"desired": {"a": 1, "b": None, "c": {"d": None}}})
    assert doc["desired"] == {"a": 1, "c": {}}
    assert shadows.update(name, "config", {"desired": None})["desired"] is None  # 문서 칸 삭제
