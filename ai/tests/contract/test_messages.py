"""메시지 — 계약 예시와 게이트웨이 · 가상 미터가 실제로 만들고 읽는 메시지를 messages.schema.json으로 검증.

메시지 7종(계약 v1.3) + 프로파일 ProfileDoc. PipelineInput · StepOutput의 실제 단계 입출력은
test_pipeline_messages.py가 봅니다 (docs/ai/testing.md '계약 시험 목록').
"""

import json
from datetime import UTC, datetime
from typing import cast

import boto3
import jsonschema
import pytest
from pymodbus.client import ModbusTcpClient
from tests.support import EnvSettings

from autobridge_ai.edge import gateway as edge_gw
from autobridge_ai.edge import shadows as edge_sh
from autobridge_ai.meter.main import IotTwinShadow, apply_shadow
from autobridge_ai.twin.adapter import PointRead
from autobridge_ai.twin.meter_model import ADDR_STATUS, ALARM_BITS, MeterModel

pytestmark = pytest.mark.contract

MESSAGES = [
    *("Telemetry", "ShadowConfigDesired", "ShadowTwinDesired", "CommandDesired", "CommandReported"),
    *("PipelineInput", "StepOutput"),
]
NOW = datetime(2026, 11, 21, 5, 3, 1, tzinfo=UTC)
DEVICE = "dev_01JD3S1A2B3C4D5E6F7G8H9J0K"


def assert_utc(value: str) -> None:
    """계약 공통 규칙: 시간은 ISO 8601 UTC (스키마 format은 검사기가 보지 않으므로 따로)."""
    assert value.endswith("Z")
    assert datetime.fromisoformat(value).utcoffset().total_seconds() == 0


def test_message_examples_match_json_schema(load_contract, message_validator):
    examples = load_contract("examples.json")["messages"]
    assert set(examples) == set(load_contract("messages.schema.json")["$defs"])
    for name, payload in examples.items():
        message_validator(name).validate(payload)


@pytest.mark.parametrize("name", MESSAGES)
def test_schema_rejects_each_missing_required_field(load_contract, message_validator, name):
    example = load_contract("examples.json")["messages"][name]
    validator = message_validator(name)
    for field in load_contract("messages.schema.json")["$defs"][name]["required"]:
        broken = {k: v for k, v in example.items() if k != field}
        with pytest.raises(jsonschema.ValidationError):
            validator.validate(broken)


def test_gateway_telemetry_matches_schema(check_message):
    profile = {"version": 3, "points": []}
    names = ["volt_avg", "curr_avg", "power_active_total", "energy_active_import", "pf_total"]
    values = dict(zip([*names, "freq"], [220.9, 12.9, 2.71, 1285.0, 0.95, 60.0], strict=True))
    full = {k: PointRead(k, v, v) for k, v in values.items()}
    partial = {"volt_avg": PointRead("volt_avg", 220.9, 220.9)}  # 나머지 0 · out_of_range
    for reads, status in ((full, "ok"), (partial, "out_of_range")):
        telemetry = edge_gw.build_telemetry(DEVICE, profile, reads, 0b10101, NOW)
        check_message("Telemetry", telemetry)
        assert (telemetry["status"], telemetry["profileVersion"]) == (status, 3)
        assert telemetry["tsMs"] == int(NOW.timestamp() * 1000)
        assert_utc(telemetry["ts"])


class FakeClient:
    def __init__(self) -> None:
        self.writes: list[int] = []

    def write_coil(self, address, value, device_id):
        self.writes.append(address)
        return type("Ok", (), {"isError": lambda self: False})()


class FakeDevice(edge_gw.Device):
    def read(self, fc: int, address: int, count: int) -> list[int]:
        return [0] * count  # 다시 읽은 최대 수요 전력 = 0


def write_profile(load_contract) -> dict:
    """계약 예시 ProfileDoc + 계약 CommandDesired와 같은 칸의 쓰기 포인트 · 다시 읽는 포인트."""
    profile = load_contract("examples.json")["messages"]["ProfileDoc"]
    base = profile["points"][0]
    command = load_contract("examples.json")["messages"]["CommandDesired"]["command"]

    def point(point_id: str, fc: int, register: int, address: int, access: str) -> dict:
        source = base["source"] | {"fc": fc, "register": register, "address": address}
        source |= {"count": 1, "type": "uint16"}
        return base | {"pointId": point_id, "access": access, "source": source, "range": []}

    profile["points"] = [
        point("max_demand_w_reset", 5, command["register"], command["address"], "write"),
        # 사전 max_demand_w: GIMAC1000 30147번(W) → 화면 kW
        point(edge_gw.READBACK_POINT, 4, 30147, 146, "read") | {"unit": "kW"},
    ]
    return profile


def test_gateway_reads_command_desired_and_reports_schema(load_contract, check_message):
    desired = load_contract("examples.json")["messages"]["CommandDesired"]
    profile = write_profile(load_contract)
    config = {"connection": profile["connection"]}
    client = FakeClient()
    device = FakeDevice(
        DEVICE, config, profile, cast(ModbusTcpClient, client)
    )  # Modbus 쓰기만 흉내
    gw = edge_gw.Gateway(EnvSettings(), edge_sh.Shadows(), None, None, set, lambda: NOW)
    gw.shadows.update(edge_sh.thing(DEVICE), "command", {"desired": desired})

    reported = gw.run_command(device)
    check_message("CommandReported", reported)
    assert (reported["requestId"], reported["result"]) == (desired["requestId"], "written")
    assert reported["readback"] == {"maxDemandW": 0}
    assert_utc(reported["at"])
    assert client.writes == [desired["command"]["address"]]
    assert gw.shadows.get(edge_sh.thing(DEVICE), "command")["reported"] == reported


@pytest.mark.parametrize("valid", [True, False])
def test_gateway_reads_profile_doc_from_s3(load_contract, aws_settings, valid):
    """S3 profiles/{profileId}/v{n}/profile.json의 ProfileDoc — 계약 예시는 적용, 필수 칸이 빠지면 거절."""
    settings = aws_settings
    s3 = boto3.client("s3", region_name=settings.aws_region)
    location = {"LocationConstraint": settings.aws_region}
    s3.create_bucket(Bucket=settings.bucket, CreateBucketConfiguration=location)
    profile = load_contract("examples.json")["messages"]["ProfileDoc"]
    if not valid:
        del profile["points"][0]["evidence"]
    key = f"profiles/{profile['profileId']}/v{profile['version']}/profile.json"
    s3.put_object(Bucket=settings.bucket, Key=key, Body=json.dumps(profile).encode())
    gw = edge_gw.Gateway(settings, edge_sh.Shadows(), None, s3, set, lambda: NOW)
    desired = {"profileId": profile["profileId"], "profileVersion": 1, "s3Key": key}
    desired["connection"] = profile["connection"]
    gw.shadows.update(edge_sh.thing(DEVICE), "config", {"desired": desired})

    device = gw.sync_config(DEVICE)
    if valid:
        assert device.profile == profile
        device.client.close()
    else:
        assert device is None


class Recording(edge_sh.Shadows):
    """게이트웨이가 report로 넘긴 값을 그대로 남김 (저장본은 IoT처럼 null 칸이 지워짐)."""

    def __init__(self) -> None:
        super().__init__()
        self.reports: list[tuple[str, dict]] = []

    def report(self, thing_name: str, name: str, reported: dict) -> None:
        self.reports.append((name, reported))
        super().report(thing_name, name, reported)


def test_gateway_applies_contract_config_desired(load_contract, aws_settings, check_message):
    """계약 예시 ShadowConfigDesired → null 칸이 지워진 desired로 와도 적용, config reported = 스키마 그대로."""
    settings, examples = aws_settings, load_contract("examples.json")["messages"]
    desired, profile = examples["ShadowConfigDesired"], examples["ProfileDoc"]
    s3 = boto3.client("s3", region_name=settings.aws_region)
    location = {"LocationConstraint": settings.aws_region}
    s3.create_bucket(Bucket=settings.bucket, CreateBucketConfiguration=location)
    s3.put_object(Bucket=settings.bucket, Key=desired["s3Key"], Body=json.dumps(profile).encode())
    shadows = Recording()
    gw = edge_gw.Gateway(settings, shadows, None, s3, set, lambda: NOW)
    shadows.update(edge_sh.thing(DEVICE), "config", {"desired": desired})
    stored = shadows.desired(edge_sh.thing(DEVICE), "config")["connection"]
    assert not {"baud", "parity", "deviceInstance"} & set(stored)  # IoT Shadow처럼 null 칸 없음

    device = gw.sync_config(DEVICE)
    assert device is not None and device.profile == profile
    assert device.config == desired  # 빠진 칸은 null로 채워 적용
    device.client.close()
    [(name, reported)] = shadows.reports
    assert name == "config" and reported == desired
    check_message("ShadowConfigDesired", reported)


def test_hand_config_model_accepts_contract_example(load_contract, check_message):
    """edge/main.py의 손 모델 ShadowConfigDesired — 계약 예시를 받고, model_dump(by_alias)가 스키마 그대로."""
    example = load_contract("examples.json")["messages"]["ShadowConfigDesired"]
    dumped = edge_gw.ShadowConfigDesired.model_validate(example).model_dump(by_alias=True)
    check_message("ShadowConfigDesired", dumped)
    assert dumped == example


@pytest.mark.parametrize("alarm", [None, "pf"])
def test_meter_applies_contract_twin_desired(load_contract, alarm):
    """계약 예시 ShadowTwinDesired(경보 하나를 켠 것도) → twin Shadow → 가상 미터의 전압 · 30527 경보 비트."""
    desired = load_contract("examples.json")["messages"]["ShadowTwinDesired"]
    if alarm:
        desired["alarms"][alarm] = True
    shadows = edge_sh.Shadows()
    shadows.update(edge_sh.thing(DEVICE), "twin", {"desired": desired})
    model = MeterModel()
    model.alarms["thd"] = True  # desired가 끈 경보는 꺼져야 함
    reported = apply_shadow(model, IotTwinShadow(shadows, [edge_sh.thing(DEVICE)]))
    # 예시 desired는 alarmBits · rampMs(v1.6)를 가짐 — alarmBits가 30527 칸 전체 값, 램프 중이면 아직 시작 전압
    bits = desired.get("alarmBits")
    expected = bits if bits is not None else sum(1 << b for k, b in ALARM_BITS.items() if desired["alarms"][k])  # fmt: skip
    assert model.read(4, ADDR_STATUS, 1) == [expected] and reported["alarmBits"] == expected
    assert (
        model.applied_desired == desired and model._ramp[2] == desired["volt"]
    )  # 목표 전압으로 램프 중
    assert reported["baseVolt"] == 220.9 and reported["appliedAt"].endswith("Z")
    assert shadows.get(edge_sh.thing(DEVICE), "twin")["reported"] == reported
    assert set(reported) <= set(load_contract("openapi.public.json")["components"]["schemas"]["TwinState"]["properties"]["reported"]["properties"])  # fmt: skip
    plain_desired = {
        k: desired[k] for k in ("volt", "alarms")
    }  # v1.3 모양(새 칸 없음)도 그대로 반영
    shadows.update(edge_sh.thing(DEVICE), "twin", {"desired": plain_desired})
    again = apply_shadow(model, IotTwinShadow(shadows, [edge_sh.thing(DEVICE)]))
    assert again["volt"] == desired["volt"] and model.extra_bits == 0
