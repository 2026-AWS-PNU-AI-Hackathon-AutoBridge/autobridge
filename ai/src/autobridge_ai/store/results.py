"""시험 결과 테이블 쓰기 — autobridge_tests(측정) · autobridge_regression(정기 시험). 두 테이블 모두 AI 칸.

칸 소유(docs/backend/data-model.md): 처음 만들 때만 attribute_not_exists 조건 PutItem, 그 뒤엔 UpdateItem.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from typing import Any

from botocore.exceptions import ClientError

from autobridge_ai.settings import Settings, get_settings
from autobridge_ai.store import resource
from autobridge_ai.store.codec import iso_ms
from autobridge_ai.store.codec import to_ddb as _ddb

# 계약 dynamodb-tables.json의 ttl 칸 · docs/backend/data-model.md TTL 30일
REGRESSION_TTL = timedelta(days=30)


def table(name: str, settings: Settings | None = None):
    s = settings or get_settings()
    return resource("dynamodb", s).Table(s.table(name))


def put_summary(summary: dict[str, Any], *, tbl=None) -> list[str]:
    """TestSummary를 칸별로 나눠 씁니다. 쓴 metric 목록.

    한 칸 = 한 항목: PK scope · SK metric(TestSummary 칸 이름) · 그 칸 이름의 속성 하나(값 그대로).
    예: {scope: all, metric: accuracy, accuracy: {value, rows, cells}}. 계약 밖 속성은 쓰지 않습니다.
    """
    tbl = tbl or table("tests")
    scope, written = summary["scope"], []
    for metric, value in summary.items():
        if metric in ("scope", "reports"):  # reports는 report#{jobId} 항목에서 모음 (put_report)
            continue
        key = {"scope": scope, "metric": metric}
        try:
            tbl.put_item(
                Item=key | {metric: _ddb(value)}, ConditionExpression="attribute_not_exists(metric)"
            )
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
            tbl.update_item(
                Key=key,
                UpdateExpression="SET #m = :v",
                ExpressionAttributeNames={"#m": metric},
                ExpressionAttributeValues={":v": _ddb(value)},
            )
        written.append(metric)
    return written


REPORT_PREFIX = "report#"
RUN_METRICS = ("tests", "scenarios")  # 가상 미터 시험 한 번이 채우는 TestSummary 칸


def put_test_run(job_id: str, result: Any, *, tbl=None) -> list[str]:
    """가상 미터 시험 한 번(TwinTestResult)을 scope {jobId}의 D1 측정으로 씁니다 — 다시 시험하면 덮어써서
    마지막(수리 뒤 재시험) 결과가 남습니다. {measured, tests{passed, total}, scenarios}."""
    run = {
        "tests": {"passed": result.passed, "total": len(result.items)},
        "scenarios": result.scenarios,
    }
    return put_summary({"scope": job_id, "measured": True} | run, tbl=tbl)


def publish_test_run(job_id: str, *, tbl=None) -> list[str]:
    """작업이 끝났을 때(finish) 그 작업의 마지막 시험(scope {jobId})을 scope all에 올립니다 — D1 전체 요약의
    시험 항목 · 통과 · 시나리오는 가장 최근에 끝난 작업의 마지막 시험. 시험 기록이 없으면 쓰지 않음([])."""
    tbl = tbl or table("tests")
    got = {
        m: item[m]
        for m in RUN_METRICS
        if (item := tbl.get_item(Key={"scope": job_id, "metric": m}).get("Item")) and m in item
    }
    if "tests" not in got:
        return []
    return put_summary(
        {"scope": "all", "measured": True} | json.loads(json.dumps(got, default=float)), tbl=tbl
    )


def report_row(job: dict, passed: bool, now: datetime) -> dict:
    """TestSummary.reports 한 줄 — 작업 · 설비 이름 · 통과 여부 · 확인 시각(UTC ms Z)."""
    device = job.get("device") or {}
    return {
        "jobId": job["jobId"],
        "deviceName": device.get("name") if isinstance(device, dict) else None,
        "result": "pass" if passed else "fail",
        "checkedAt": iso_ms(now),
        "evidenceUrl": None,
    }


def put_report(report: dict[str, Any], *, tbl=None) -> list[dict]:
    """보고서 한 줄을 scope all과 scope {jobId} 두 곳에 metric report#{jobId}로 씀 (다시 쓰면 덮어씀).

    항목: {scope, metric: "report#<jobId>", report: TestSummary.reports 한 줄}. Spring D1이 metric이
    report#로 시작하는 항목의 report 칸을 모아 reports[]로 보냅니다."""
    tbl = tbl or table("tests")
    metric = REPORT_PREFIX + report["jobId"]
    items = [
        {"scope": scope, "metric": metric, "report": _ddb(report)}
        for scope in ("all", report["jobId"])
    ]
    for item in items:
        tbl.put_item(Item=item)
    return items


def put_regression_run(site: str, run: dict[str, Any], *, tbl=None, now: datetime) -> None:
    """RegressionRun {ts, passRate, failed} 한 줄 + ttl(30일). 한 번 쓰고 고치지 않습니다."""
    tbl = tbl or table("regression")
    ttl = int((now + REGRESSION_TTL).timestamp())
    item = {"site": site, **_ddb(run), "ttl": ttl}
    tbl.put_item(Item=item, ConditionExpression="attribute_not_exists(ts)")
