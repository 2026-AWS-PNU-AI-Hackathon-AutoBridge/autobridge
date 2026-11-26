"""Finish · NeedsHuman — 작업을 끝 상태로 옮기고 D1 시험 보고서를 쓴다."""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError

from autobridge_ai.pipeline.common import Event, clock, step
from autobridge_ai.store.dynamodb import get_job, update_job
from autobridge_ai.store.results import publish_test_run, put_report, report_row

log = logging.getLogger(__name__)

FINISH = {"integration": "review", "fault_test": "done"}  # 통과한 작업 종류 → 끝 상태


@step
def finish(ev: Event, **_: Any) -> dict[str, Any]:
    """통과면 integration → review, fault_test → done. 수리 3번 실패면 needs_human(NeedsHuman도 이 단계).

    정기 시험(entry=regression)은 기록할 작업이 없어 그대로 끝낸다. 보고서를 쓰지 못해도 작업 상태는 그대로다."""
    if ev.is_regression:
        return ev.out()
    job = get_job(ev.job_id)
    if job is None:
        raise LookupError(f"작업이 없습니다: {ev.job_id}")
    if ev.passed:
        status, state = ("running", FINISH[job["type"]]), "passed"
    else:
        status, state = ("repairing", "needs_human"), "gave_up"
    attrs = clock(job, "finish")
    if job.get("repair"):
        attrs["repair"] = job["repair"] | {"state": state}
    update_job(ev.job_id, attrs, status=status)
    if job["type"] in FINISH:  # D1 시험 보고서 — 통과 · needs_human 모두
        try:
            put_report(report_row(job, ev.passed, datetime.now(UTC)))
            publish_test_run(ev.job_id)  # D1 전체 요약 = 이 작업의 마지막(수리 뒤 재시험) 결과
        except (BotoCoreError, ClientError):
            log.exception("시험 보고서를 쓰지 못함 jobId=%s", ev.job_id)
    return ev.out()
