"""Fail — 상태 머신 Catch가 모든 단계 오류를 보내는 곳. 오류를 작업에 기록하고 끝 상태로 옮긴다."""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from autobridge_ai.logs import configure_logging
from autobridge_ai.pipeline.common import Event, clock, dry_run
from autobridge_ai.store.dynamodb import get_job, update_job

log = logging.getLogger(__name__)

_ARN = re.compile(r"arn:aws[\w-]*:[^\s'\"]+")
_ACCOUNT = re.compile(r"\b\d{12}\b")
MAX_ERROR_CHARS = 200


def fail(event: dict[str, Any], context: Any = None, **_: Any) -> dict[str, Any]:
    """오류 기록 · status=failed.

    입력은 `{"message": PipelineInput(+ StepOutput), "error": {"Error", "Cause"}}`다. 상태 머신이 Catch 결과를
    message 밖 `$.error`에 두고, Fail 단계의 Payload에서 둘을 나눠 넘긴다. 수리 중(repairing)의 오류는 전이표에
    failed가 없어 needs_human으로 둔다. 화면에 가는 message는 짧은 요약뿐이다. Lambda 오류의 Cause에는
    stackTrace · 파일 경로 · ARN이 들어 있어 로그에만 남긴다."""
    configure_logging()
    ev = Event.parse(event["message"])
    if ev.dry_run:
        return dry_run(ev)
    err = event.get("error") or {}
    log.error("파이프라인 실패", extra={"jobId": ev.job_id, "error": err})
    job = None if ev.is_regression else get_job(ev.job_id)
    if job is None:  # 기록할 작업이 없다 (정기 시험 포함)
        return ev.out(ok=False, passed=False)
    code = str(err.get("Error") or "INTERNAL")[:100]
    attrs = clock(job, job.get("step") or "fail") | {
        "error": {"code": code, "message": error_summary(err.get("Cause"))}
    }
    if job["status"] == "repairing":
        attrs["repair"] = (job.get("repair") or {}) | {"state": "gave_up"}
        update_job(ev.job_id, attrs, status=("repairing", "needs_human"))
    else:
        update_job(ev.job_id, attrs, status=({"queued", "running"}, "failed"))
    return ev.out(ok=False, passed=False)


def error_summary(cause: Any) -> str:
    """Step Functions Cause → 화면에 보일 한 줄.

    Lambda 오류는 `{"errorType", "errorMessage", "stackTrace"}` JSON이라 종류와 메시지 앞부분만 쓴다.
    ARN · 계정 번호는 가린다."""
    text = str(cause or "")
    try:
        data = json.loads(text)
    except ValueError:
        data = None
    if isinstance(data, dict) and "errorMessage" in data:
        text = f"{data.get('errorType', 'Error')}: {data['errorMessage']}"
    text = _ACCOUNT.sub("***", _ARN.sub("arn:***", text))
    return " ".join(text.split())[:MAX_ERROR_CHARS]
