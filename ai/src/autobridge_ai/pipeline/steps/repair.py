"""Repair — 수리 Agent(AgentCore Runtime)를 한 번 불러 초안을 고친다. 다음 단계는 Validate다."""

from __future__ import annotations

import logging
from typing import Any

from botocore.exceptions import ClientError

from autobridge_ai.contracts.message_models import ProfileDoc
from autobridge_ai.pipeline.common import Event, RepairFn, begin, step
from autobridge_ai.pipeline.limits import MAX_REPAIR
from autobridge_ai.runtime.client import invoke_runtime
from autobridge_ai.settings import get_models, get_settings
from autobridge_ai.store import s3
from autobridge_ai.store.dynamodb import add_job_tokens, put_job_points, update_job
from autobridge_ai.store.ops import OpsStore

log = logging.getLogger(__name__)


@step
def repair(ev: Event, *, repair: RepairFn | None = None, **_: Any) -> dict[str, Any]:
    """수리 Agent 1회 → 고친 초안, 작업 repair 칸(history), attempt+1.

    수리 Agent에는 앞 시도의 patch(history)를 함께 넘겨 되돌리는 수정을 거절하게 한다. 근거 원문은 작업 문서,
    고장 시험처럼 문서가 없으면 설비 프로파일을 만든 연동 작업의 매뉴얼에서 읽는다(못 찾으면 null).
    Span(traces)은 Runtime 훅이 쓴다."""
    attempt = ev.attempt + 1
    state = {"attempt": attempt, "max": MAX_REPAIR, "state": "repairing"}
    job = begin(ev, "repair", repair=state)  # 첫 수리면 running → repairing, 재수리는 그대로
    history = (job.get("repair") or {}).get("history", [])
    if not job.get("draftKey"):
        raise ValueError("수리할 초안(draftKey)이 없습니다")
    draft = s3.get_json(job["draftKey"])
    doc_key = (job.get("doc") or {}).get("docKey") or OpsStore().source_doc_key(job.get("deviceId"))
    payload = {
        "jobId": ev.job_id,
        "attempt": attempt,
        "docKey": doc_key,
        "profile": draft,
        "history": history,
    }
    answer = (repair or invoke_repair_agent)(payload)
    _add_agent_tokens(ev.job_id, answer.get("usage"))
    fixed = ProfileDoc.model_validate(answer.get("profile") or draft)
    s3.put_json(job["draftKey"], fixed.model_dump(by_alias=True, mode="json"))
    put_job_points(ev.job_id, fixed.points)
    update_job(ev.job_id, {"repair": state | {"history": history + (answer.get("changes") or [])}})
    return ev.out(attempt=attempt)


def invoke_repair_agent(payload: dict[str, Any]) -> dict[str, Any]:
    """AgentCore 수리 Agent 1회. 요청 · 응답 모양은 runtime/app.py `RepairRequest`다.

    대상은 `AUTOBRIDGE_REPAIR_RUNTIME_ARN`이다. 로컬은 `http://agent-runtime:8080`, AWS는 Runtime ARN."""
    target = get_settings().repair_runtime_arn
    if not target:
        raise RuntimeError("AUTOBRIDGE_REPAIR_RUNTIME_ARN이 비어 있습니다")
    return invoke_runtime(target, payload)


def _add_agent_tokens(job_id: str, usage: dict[str, Any] | None) -> None:
    """수리 Agent가 쓴 토큰 · 비용을 작업 tokens · costUsd에 더한다. 못 더해도 수리는 계속한다."""
    if not usage or not (usage.get("input") or usage.get("output")):
        return
    tin, tout = int(usage.get("input", 0)), int(usage.get("output", 0))
    cost = get_models().agent.cost_usd(tin, tout) or 0.0
    try:
        add_job_tokens(job_id, tin, tout, cost_usd=cost)
    except ClientError:
        log.warning("수리 토큰을 작업에 더하지 못함 jobId=%s", job_id, exc_info=True)
