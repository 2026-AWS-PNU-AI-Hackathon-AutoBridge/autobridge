"""로컬 파이프라인 실행기 (I7) — 로컬에서 Step Functions 대신 같은 단계 함수를 차례로 실행한다.

backend는 `AUTOBRIDGE_SFN_PIPELINE_ARN`이 비었을 때 ai-api `POST /v1/local/pipeline`(LocalPipelineRequest)으로
부르고, 라우터는 `start_pipeline`으로 백그라운드에서 돌린 뒤 바로 202를 돌려준다. 흐름은 상태 머신
(docs/ai/pipeline.md)과 같다:
- full: Inspect → ParsePages(묶음 수만큼 동시 호출, 최대 4) → Standardize → Validate → Generate
- twin_test: TwinTest부터
- 그 뒤 Choice: passed → Finish / attempt < 3 → Repair → Validate → Generate → TwinTest / 그 밖 → NeedsHuman
- 어느 단계든 오류면 Fail
"""

from __future__ import annotations

import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from autobridge_ai.contracts.message_models import PipelineInput
from autobridge_ai.pipeline import handlers as h
from autobridge_ai.pipeline.common import Event, RepairFn, load_extract
from autobridge_ai.pipeline.limits import MAX_REPAIR

log = logging.getLogger(__name__)
ENTRIES = ("full", "twin_test")  # regression(정기 시험)은 EventBridge Scheduler → Step Functions만
PARSE_WORKERS = 4  # ParsePages Map 동시 실행 상한과 같게 (docs/ai/pipeline.md)


def run_pipeline(request: dict[str, Any], *, bedrock=None, repair: RepairFn | None = None) -> dict:
    """한 작업을 끝까지 실행하고 마지막 StepOutput을 돌려줍니다. bedrock · repair는 시험용 가짜.
    요청이 PipelineInput이 아니면(예: fault가 글자) 작업을 건드리지 않고 ValidationError · ValueError."""
    first = PipelineInput.model_validate({"deviceId": None, **request})
    state: dict[str, Any] = first.model_dump(by_alias=True, exclude_unset=True)  # 계약 칸만
    Event.parse(state)
    try:
        if first.entry not in ENTRIES:
            raise ValueError(f"로컬 실행기가 모르는 시작 단계입니다: {first.entry}")
        if first.entry == "full":
            state |= h.inspect(state)
            state |= _parse_pages(state, bedrock)
            for fn in (h.standardize, h.validate, h.generate):
                state |= fn(state, bedrock=bedrock)
        while True:
            state |= h.twintest(state)
            if state["passed"] or state["attempt"] >= MAX_REPAIR:
                return h.finish(state)
            for fn in (h.repair, h.validate, h.generate):
                state |= fn(state, bedrock=bedrock, repair=repair)
    except Exception as exc:
        log.exception("파이프라인 실패 %s", first.job_id)
        # Catch 오류 — 계약 메시지와 나눠 넘김 (Step Functions Catch와 같은 모양)
        error = {"Error": type(exc).__name__, "Cause": str(exc)}
        return h.fail({"message": state, "error": error})


def _parse_pages(state: dict[str, Any], bedrock) -> dict:
    """ParsePages — Step Functions Map처럼 묶음 수만큼(최대 PARSE_WORKERS) 같은 단계 함수를 동시에 부름.
    묶음 가져가기 · 대조 한 번은 단계 함수(pipeline/claims.py)가 지킨다. 하나라도 실패하면 그 오류."""
    groups = load_extract(state["jobId"])["inspection"].get("pageGroups") or [[]]
    workers = max(1, min(PARSE_WORKERS, len(groups)))
    if workers == 1:
        return h.parse(state, bedrock=bedrock)
    with ThreadPoolExecutor(workers, thread_name_prefix="parse") as pool:
        calls = [pool.submit(h.parse, state, bedrock=bedrock) for _ in range(workers)]
        outs = [c.result() for c in calls]  # 모두 기다림 — 하나라도 실패면 그 오류
    return outs[0]


def start_pipeline(request: dict[str, Any]) -> threading.Thread:
    """I7 — 백그라운드로 실행 (요청은 바로 202). 로컬 개발 전용이라 동시 실행 상한은 두지 않는다."""
    thread = threading.Thread(target=run_pipeline, args=(request,), daemon=True)
    thread.start()
    return thread
