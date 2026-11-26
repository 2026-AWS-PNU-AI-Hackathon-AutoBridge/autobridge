"""운영 Agent · 경보 Lambda가 쓴 테이블 항목이 계약 스키마를 통과 (ControlRequest · Diagnosis · Blocked · Notification)."""

import re

import jsonschema
import pytest

from autobridge_ai.agents.tools.ops_tools import OpsSession
from autobridge_ai.pipeline import alert
from autobridge_ai.store.ops import plain

pytestmark = pytest.mark.contract
ULID = re.compile(r"[0-7][0-9A-HJKMNP-TV-Z]{25}")
FLAG = "1) Bit 3 : 역률 이상 (0 : 정상, 1 : 이상)"


def _nullable(schema):
    """OpenAPI 3.0 nullable → JSON Schema type [.., "null"]."""
    if isinstance(schema, dict):
        out = {k: _nullable(v) for k, v in schema.items() if k != "nullable"}
        if schema.get("nullable"):
            out["type"] = [schema["type"], "null"]
        return out
    return [_nullable(v) for v in schema] if isinstance(schema, list) else schema


@pytest.fixture(scope="module")
def schemas(load_contract) -> dict:
    s = _nullable(load_contract("openapi.public.json")["components"]["schemas"])
    return {
        "ControlRequest": s["ControlList"]["properties"]["items"]["items"],
        "Blocked": s["ControlList"]["properties"]["blocked"]["items"],
        "Diagnosis": s["Diagnosis"],
        "Notification": s["NotificationList"]["properties"]["items"]["items"],
    }


def check(schema: dict, item: dict, drop: set[str]) -> None:
    body = {k: v for k, v in plain(item).items() if k not in drop}
    jsonschema.Draft202012Validator(schema, format_checker=jsonschema.FormatChecker()).validate(
        body
    )
    # 필수 칸은 모두, 계약 밖 칸은 없음 (v1.6 optional 칸 — Diagnosis causes · recommendations 등은 있어도 됨)
    assert set(schema["required"]) <= set(body) <= set(schema["properties"])


def scan(store, name):
    return store._table(name).scan()["Items"]


def test_test_tables_match_contract(load_contract, ops_tables, api_tables):
    tables = {t["name"]: t for t in load_contract("dynamodb-tables.json")["tables"]}
    for name, (pk, sk, types) in (ops_tables | api_tables).items():
        t = tables[f"autobridge_{name}"]
        assert (t["partitionKey"], t["sortKey"]) == (pk, sk)
        assert all(t["keyTypes"][k] == v for k, v in types.items())


def test_written_items_match_schemas(ops, schemas):
    ops.put_telemetry([0.96, 0.82])
    s = OpsSession(ops.device, ops.profile, ops.store, interpreter=ops.Interpreter(),
                   clock=lambda: ops.now)  # fmt: skip
    s.decode_status_flags()
    s.run_analysis("print(1)", chart=True)
    assert s.propose_control("max_demand_w_reset", "월 점검", "최대 수요전력만 0", "low")["ok"]
    assert not s.propose_control("wh_reset", "x", "x", "high")["ok"]
    ev = [{"page": 8, "row": None, "text": "1) Bit 3 : 역률 이상 (0 : 정상, 1 : 이상)"}]
    assert s.report_diagnosis("역률이 0.96에서 0.82로 떨어졌습니다.", ev)["ok"]

    [req] = scan(ops.store, "control_requests")
    assert ULID.fullmatch(req["requestId"].removeprefix("cr_"))  # cr_ + ULID (ID 규칙)
    audit = [a for a in scan(ops.store, "audit") if a["requestId"] == req["requestId"]]
    entries = [{k: a[k] for k in ("ts", "actor", "action", "detail")} for a in audit]
    check(schemas["ControlRequest"], req | {"audit": entries}, set())
    assert req["status"] == "pending" and [e["action"] for e in entries] == ["proposed"]
    [blocked] = scan(ops.store, "blocked")
    check(schemas["Blocked"], blocked, {"site", "ttl"})
    [diag] = scan(ops.store, "diagnoses")
    check(schemas["Diagnosis"], diag, {"chartKey", "ttl"})
    assert diag["causes"] and diag["recommendations"]  # Agent가 비워 경보 비트 코드 목록으로


def test_agent_causes_and_recommendations_match_schema(ops, schemas):
    """v1.6: Agent가 준 원인 · 권고를 그대로 저장, control=true 권고는 이번 제안 ID를 controlRequestId로."""
    ops.put_telemetry([0.82])
    s = OpsSession(ops.device, ops.profile, ops.store, clock=lambda: ops.now)
    s.decode_status_flags()
    request_id = s.propose_control("max_demand_w_reset", "월 점검", "최대 수요전력만 0", "low")[
        "requestId"
    ]
    recs = [{"action": "콘덴서 점검", "reason": "역률 경보"},
            {"action": "최대 수요전력 초기화 승인", "reason": "월 점검", "control": True}]  # fmt: skip
    ev = [{"page": 8, "row": None, "text": FLAG}]
    assert s.report_diagnosis("역률 경보가 켜졌습니다.", ev, ["콘덴서 고장"], recs)["ok"]
    [diag] = scan(ops.store, "diagnoses")
    check(schemas["Diagnosis"], diag, {"chartKey", "ttl"})
    assert diag["causes"] == ["콘덴서 고장"]
    assert [r["controlRequestId"] for r in diag["recommendations"]] == [None, request_id]


def test_alert_code_diagnosis_matches_schema(ops, schemas):
    ops.put_telemetry([0.82])
    alert.handle(ops.store.telemetry(ops.device, 0, 1)[-1], ops.store, ops.now)
    [diag] = scan(ops.store, "diagnoses")
    check(schemas["Diagnosis"], diag, {"chartKey", "ttl"})
    assert diag["causes"] and diag["recommendations"][0]["controlRequestId"] is None


def test_alert_notification_matches_schema(ops, schemas):
    ops.put_telemetry([0.82])
    out = alert.handle(ops.store.telemetry(ops.device, 0, 1)[-1], ops.store, ops.now)
    assert out["notified"]
    [n] = scan(ops.store, "notifications")
    check(schemas["Notification"], n, {"site", "sk", "ttl"})


def test_malformed_evidence_rejected_and_not_saved(ops, schemas):
    """report_diagnosis는 저장 전에 근거 칸 · 타입을 Diagnosis.evidence대로 검사 — 틀리면 도구 오류, 저장 없음."""
    s = OpsSession(ops.device, ops.profile, ops.store, clock=lambda: ops.now)
    ev = {"page": 8, "row": None, "text": FLAG}
    for bad in (ev | {"row": "16"}, ev | {"row": 1.5}, ev | {"page": "8"}, ev | {"page": True},
                ev | {"page": 0}, {"page": 8, "text": FLAG}, ev | {"text": 3}):  # fmt: skip
        out = s.report_diagnosis("역률 경보가 켜졌습니다.", [bad])
        assert (
            not out["ok"] and out["rejected"].startswith("근거 형식") and out["evidence"] == [bad]
        )
    assert scan(ops.store, "diagnoses") == []
    assert s.report_diagnosis("역률 경보가 켜졌습니다.", [ev])["ok"]
    [diag] = scan(ops.store, "diagnoses")
    check(schemas["Diagnosis"], diag, {"chartKey", "ttl"})
