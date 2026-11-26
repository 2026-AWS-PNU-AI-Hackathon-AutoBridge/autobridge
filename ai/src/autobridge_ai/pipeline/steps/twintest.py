"""TwinTest — 가상 미터로 초안을 시험한다. 정기 시험(entry=regression)도 이 단계로 들어온다."""

from __future__ import annotations

import logging
import time
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError

from autobridge_ai.logs import configure_logging
from autobridge_ai.pipeline.common import Event, begin, dry_run, remaining_s, step
from autobridge_ai.pipeline.limits import REGRESSION_MARGIN_S
from autobridge_ai.store import s3
from autobridge_ai.store.dynamodb import update_job
from autobridge_ai.store.results import put_test_run
from autobridge_ai.twin.faults import inject
from autobridge_ai.twin.generic import twin_scenarios
from autobridge_ai.twin.run_twin_test import run_twin_test

log = logging.getLogger(__name__)

FAULT_META = "fault-injected"  # 고장을 넣은 초안의 S3 메타데이터 — 재시도가 고장을 두 번 넣지 않게


@step
def twintest(ev: Event, context: Any = None, **_: Any) -> dict[str, Any]:
    """가상 미터 시험. passed는 시나리오가 모두 통과했는지다.

    고장 시험이면 첫 시험에서 초안 사본에 고장을 넣고 그 사본을 시험 · 수리한다. 미터는 고장을 넣기 전 원본
    프로파일대로 띄운다(고장은 포인트만 바꾼다). 정기 시험이면 작업이 없으므로 정기 시험으로 보낸다."""
    if ev.is_regression:
        return run_regression(ev, context)
    job = begin(ev, "twintest")
    if not job.get("draftKey"):
        raise ValueError("시험할 초안(draftKey)이 없습니다")
    profile, meta = s3.get_json_meta(job["draftKey"])
    scenarios = None  # 프로파일로 정함 (GIMAC1000 가상 미터 · 일반 가상 미터)
    if ev.fault and ev.attempt == 0:
        scenarios = twin_scenarios(profile)
        if meta.get(FAULT_META) != ev.fault:  # 재시도면 이미 넣은 고장을 다시 넣지 않는다
            profile = inject(profile, ev.fault)
            key = s3.put_json(
                s3.job_key(ev.job_id, "profile.draft.json"),
                profile,
                metadata={FAULT_META: ev.fault},
            )
            update_job(ev.job_id, {"draftKey": key})
    result = run_twin_test(profile, scenarios)
    status = ("repairing", "running") if result.ok and job["status"] == "repairing" else None
    update_job(ev.job_id, {"result": result.for_agent()}, status=status)
    try:  # D1 scope {jobId} — 재시험마다 덮어써 마지막 결과가 남는다 (실패해도 작업은 그대로)
        put_test_run(ev.job_id, result)
    except (BotoCoreError, ClientError):
        log.exception("시험 측정을 쓰지 못함 jobId=%s", ev.job_id)
    return ev.out(passed=result.ok)


def run_regression(ev: Event, context: Any) -> dict[str, Any]:
    """등록된 프로파일을 다시 시험한다. Lambda 남은 시간에서 여유를 뺀 때까지만 다음 프로파일을 시작한다."""
    from autobridge_ai.twin.regression import handle_regression

    deadline = time.monotonic() + remaining_s(context) - REGRESSION_MARGIN_S
    run = handle_regression(ev.raw, deadline=deadline)
    return ev.out(passed=not run["failed"])


def regression(event: dict[str, Any], context: Any = None) -> dict[str, Any]:
    """정기 시험 단독 진입점 — {entry: "regression", jobId, site?} → 등록된 프로파일 재시험 → D2 RegressionRun."""
    configure_logging()
    ev = Event.parse(event)
    if ev.dry_run:
        return dry_run(ev)
    return run_regression(ev, context)
