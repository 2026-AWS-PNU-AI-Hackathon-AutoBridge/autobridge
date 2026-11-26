"""완료 기준 'D1 measured=true' — 측정 결과가 공개 계약 D1(TestSummary) 모양이고 measured=true인지."""

import copy
from typing import Any

import jsonschema
import pytest

from autobridge_ai.evaluation import measure as m
from autobridge_ai.evaluation.dry_run import predict_dry_run

pytestmark = pytest.mark.contract


def _json_schema(node: Any) -> Any:
    """OpenAPI 3.0 `nullable` → JSON Schema (null 허용)."""
    if isinstance(node, list):
        return [_json_schema(n) for n in node]
    if not isinstance(node, dict):
        return node
    out = {k: _json_schema(v) for k, v in node.items() if k != "nullable"}
    return {"anyOf": [out, {"type": "null"}]} if node.get("nullable") else out


def test_measured_summary_matches_d1(load_contract, core_profile):
    spec = load_contract("openapi.public.json")
    schema = _json_schema(copy.deepcopy(spec["components"]["schemas"]["TestSummary"]))
    summary = m.measure(core_profile, gold=m.FIXTURE_GOLD, split="dev", predict=predict_dry_run)
    jsonschema.validate(summary, schema)
    assert summary["measured"] is True
    assert summary["tests"] == {"passed": 24, "total": 24}
    assert (summary["detection"]["caught"], summary["detection"]["total"]) == (5, 5)
    assert [s["name"] for s in summary["scenarios"]] == [
        "normal", "voltage_swing", "old_meter", "error_response", "ex_only", "comm_delay",
    ]  # fmt: skip
    assert set(summary) == set(schema["required"])
    example = load_contract("examples.json")["public"]["D1"]["response"]
    jsonschema.validate(example, schema)  # 측정 전 예시(measured=false)도 같은 틀
    assert example["heatmap"]["cols"] == summary["heatmap"]["cols"]


def test_report_row_matches_d1_reports(load_contract):
    """v1.6: finish 단계가 쓰는 보고서 한 줄(report_row)이 TestSummary.reports 항목 모양 그대로."""
    from datetime import UTC, datetime

    from autobridge_ai.store.results import report_row

    spec = load_contract("openapi.public.json")["components"]["schemas"]["TestSummary"]
    item = _json_schema(copy.deepcopy(spec["properties"]["reports"]["items"]))
    for job, passed in (({"jobId": "job_1", "device": {"name": "PM-01"}}, True), ({"jobId": "job_2"}, False)):  # fmt: skip
        row = report_row(job, passed, datetime.now(UTC))
        jsonschema.validate(row, item, format_checker=jsonschema.FormatChecker())
        assert set(item["required"]) <= set(row) <= set(item["properties"])
