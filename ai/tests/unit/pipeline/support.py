"""파이프라인 단계 시험 도움 함수 · 상수 (fixture는 conftest.py)."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from typing import Any

from tests.support import ddb_resource

from autobridge_ai.core.parse_pdf import FIELDS
from autobridge_ai.runtime.app import RepairRequest
from autobridge_ai.store.dynamodb import jobs_table

PICK = {
    "Avg Voltage": "volt_avg",
    "Avg Current": "curr_avg",
    "Total Active Power": "power_active_total",
    "Active Energy": "energy_active_import",
}
CONNECTION: dict[str, Any] = {
    "transport": "modbus_tcp",
    "host": "10.0.0.5",
    "port": 502,
    "slaveId": 1,
}
CONNECTION |= {"baud": None, "parity": None, "deviceInstance": None, "pollMs": 1000}
EXCEL_HEADER = ["Register", "Address", "Byte", "Name", "Range", "Unit", "Format", "R/W", "Swap", "Note"]  # fmt: skip
_ORDER = (
    "register",
    "address",
    "byte",
    "name",
    "range",
    "unit",
    "format",
    "access",
    "swap",
    "note",
)
COLUMNS = dict.fromkeys(FIELDS, -1) | {f: i for i, f in enumerate(_ORDER)}  # EXCEL_HEADER 열 순서
# TRAP 4 — 옛 미터 시나리오가 넘김을 봄
GIGA_NOTE = "전력량 Read 시 Giga 카운터 값(30531)을 합산 필요"
GIGA_ROW = ["30531", "530", "2", "유효전력량 Giga 카운터", "0 ~ 999", "회", "F038", "R", "X", ""]
CORE_KEEP = {*PICK.values(), "unclassified_30531"}  # 핵심 값 + Giga 카운터만 (시험 시간 줄임)
CHANGE = {"pointId": "volt_avg", "field": "wordOrder", "before": "CDAB", "after": "ABCD"}


def put_job(job_id: str = "job_1", **extra: Any) -> dict[str, Any]:
    """queued 작업 한 줄 (Spring A4가 만든 모양). extra로 칸을 덮는다."""
    item = {
        "jobId": job_id,
        "type": "integration",
        "status": "queued",
        "doc": {"docKey": "doc_1", "fileName": "manual.xlsx", "docType": "excel"},
        "wanted": list(PICK.values()),
        "connection": CONNECTION,
        "createdAt": (datetime.now(UTC) - timedelta(seconds=5)).isoformat(),
        "reviewLeft": 0,
    }
    jobs_table().put_item(Item=item | extra)
    return item


def put_pdf(aws, core_pdf_pages, pages: int = 5) -> None:
    """5쪽 PDF(쪽 묶음 2개) 작업 job_1."""
    aws.put_object(
        Bucket="autobridge-local",
        Key="uploads/doc_3/source.pdf",
        Body=core_pdf_pages(pages).read_bytes(),
    )
    put_job(doc={"docKey": "doc_3", "fileName": "m.pdf", "docType": "pdf"})


def unswap(payload: dict[str, Any]) -> dict[str, Any]:
    """가짜 수리 Agent (Runtime 답 모양): 순서를 ABCD로 되돌린 초안. 요청은 Runtime 모양인지 매번 검사."""
    RepairRequest.model_validate(payload)  # 단계 요청 = runtime/app.py RepairRequest (교차 계약)
    profile = payload["profile"]
    for p in profile["points"]:
        p["source"]["wordOrder"] = "ABCD"
    patch = {"path": "points[*].source.wordOrder", "before": "CDAB", "after": "ABCD"}
    return {"jobId": payload["jobId"], "attempt": payload["attempt"], "passed": True, "stop": "done",
            "failure": "truth", "patch": patch, "evidence": None, "retest": {"passed": 24, "total": 24},
            "changes": [CHANGE], "profile": profile, "usage": {"input": 7000, "output": 900}}  # fmt: skip


def metrics() -> dict[tuple[str, str], Any]:
    """autobridge_tests의 측정 칸 (scope, metric) → 값 (report# 항목 제외)."""
    items = ddb_resource().Table("autobridge_tests").scan()["Items"]
    out = {(i["scope"], i["metric"]): i[i["metric"]] for i in items if not i["metric"].startswith("report#")}  # fmt: skip
    return {k: _plain(v) for k, v in out.items()}


def _plain(value):
    return json.loads(json.dumps(value, default=lambda d: int(d) if d == int(d) else float(d)))


def reports() -> list[dict]:
    """autobridge_tests의 report#{jobId} 항목 (scope all · jobId 두 곳)."""
    items = ddb_resource().Table("autobridge_tests").scan()["Items"]
    return [i["report"] for i in sorted(items, key=lambda i: i["scope"]) if i["metric"].startswith("report#")]  # fmt: skip


def job_logs() -> list[dict]:
    """autobridge_job_logs 줄 (seq 순)."""
    items = ddb_resource().Table("autobridge_job_logs").scan()["Items"]
    return sorted(items, key=lambda i: i["seq"])


class LambdaContext:
    """Lambda context — 남은 시간만."""

    def __init__(self, remaining_s: float) -> None:
        self.remaining_ms = remaining_s * 1000

    def get_remaining_time_in_millis(self) -> int:
        return int(self.remaining_ms)


class FailingBedrock:
    """부르면 ZeroDivisionError."""

    def converse(self, **kw: Any) -> dict[str, Any]:
        raise ZeroDivisionError
