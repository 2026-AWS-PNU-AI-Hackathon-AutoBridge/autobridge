"""테이블 — dynamodb-tables.json 정의로 만든 표(moto)에 develop 코드가 쓰고 읽는 항목 검증.

지금은 telemetry(게이트웨이 로컬 PutItem) · devices(bySite 읽기)만 — 나머지는 docs/ai/testing.md 참고."""

import json
import re
from datetime import UTC, datetime
from pathlib import Path

import boto3
import pytest
from boto3.dynamodb.types import TypeDeserializer
from tests.support import ddb_resource

from autobridge_ai import control
from autobridge_ai.edge import gateway as edge_gw
from autobridge_ai.edge import publish as edge_pub
from autobridge_ai.edge import shadows as edge_sh
from autobridge_ai.settings import Settings
from autobridge_ai.twin.adapter import PointRead

pytestmark = pytest.mark.contract

SRC = Path(__file__).resolve().parents[2] / "src" / "autobridge_ai"
NOW = datetime(2026, 11, 21, 5, 3, 1, tzinfo=UTC)
DEVICE = "dev_01JD3S1A2B3C4D5E6F7G8H9J0K"


@pytest.fixture(scope="module")
def tables(load_contract) -> dict[str, dict]:
    return {t["name"]: t for t in load_contract("dynamodb-tables.json")["tables"]}


def test_code_table_names_are_contract_tables(load_contract, tables):
    """src의 settings.table("…") 이름 모두가 계약 표 (접두사도 계약과 같음)."""
    used = {
        name
        for path in SRC.rglob("*.py")
        for name in re.findall(r"\.table\(\"(\w+)\"\)", path.read_text(encoding="utf-8"))
    }
    assert used >= {"telemetry", "devices"}
    prefix = load_contract("dynamodb-tables.json")["tablePrefix"]
    assert Settings.model_fields["table_prefix"].default == prefix
    assert {f"{prefix}{n}" for n in used} <= set(tables)


def test_telemetry_item_is_message_fields_plus_ttl(aws_settings, tables, check_message, make_table):
    """data-model 칸 소유: autobridge_telemetry = Telemetry 메시지 칸 + ttl (키 형식은 계약대로)."""
    settings = aws_settings
    dynamodb = ddb_resource(region_name=settings.aws_region)
    spec = tables[settings.table("telemetry")]
    make_table(dynamodb, spec)
    reads = {k: PointRead(k, 1.5, 1.5) for k in control.FIELDS.values()}
    telemetry = edge_gw.build_telemetry(DEVICE, {"version": 1, "points": []}, reads, 0, NOW)
    assert telemetry is not None
    edge_pub.DynamoTelemetry(dynamodb.Table(spec["name"])).publish(telemetry)
    edge_pub.DynamoTelemetry(dynamodb.Table(spec["name"])).publish(telemetry)  # 같은 키는 한 번만

    client = boto3.client("dynamodb", region_name=settings.aws_region)  # 형식 표시(S · N) 그대로
    raw = client.scan(TableName=spec["name"])["Items"]
    assert len(raw) == 1
    for key, kind in spec["keyTypes"].items():
        assert set(raw[0][key]) == {kind}, f"{key} 키 형식"
    assert set(raw[0][spec["ttlAttribute"]]) == {"N"}
    item = {k: TypeDeserializer().deserialize(v) for k, v in raw[0].items()}
    assert item.pop(spec["ttlAttribute"]) == telemetry["tsMs"] // 1000 + 86400
    restored = json.loads(json.dumps(item, default=lambda d: int(d) if d % 1 == 0 else float(d)))
    check_message("Telemetry", restored)
    assert restored == telemetry


def test_devices_read_by_site_index(aws_settings, tables, make_table):
    """게이트웨이가 읽는 autobridge_devices — 계약의 GSI(bySite · site)로 그 현장 설비만."""
    settings = aws_settings
    dynamodb = ddb_resource(region_name=settings.aws_region)
    table = make_table(dynamodb, tables[settings.table("devices")])
    for device_id, site in (("dev_a", settings.site), ("dev_b", settings.site), ("dev_c", "other")):
        table.put_item(Item={"deviceId": device_id, "site": site})
    assert edge_gw.site_devices(table, edge_sh.Shadows(), settings.site)() == {"dev_a", "dev_b"}
