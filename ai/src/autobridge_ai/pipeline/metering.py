"""Bedrock 사용량 계량 — 단계가 부르는 Converse 호출의 토큰 · 추정 비용을 작업 기록에 더하고 상한을 건다.

core 모듈은 사용량을 돌려주지 않는다. 그래서 단계는 Bedrock 클라이언트 대신 `Meter`를 넘기고, `metered`가
호출이 끝난 뒤 작업 `tokens` · `costUsd`와 `autobridge_job_logs`에 결과를 남긴다.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from autobridge_ai.core.bedrock import bedrock_client
from autobridge_ai.pipeline.common import Event
from autobridge_ai.pipeline.limits import JOB_TOKEN_LIMIT
from autobridge_ai.settings import ModelConfig, get_models
from autobridge_ai.store.dynamodb import add_job_log, add_job_tokens, get_job

log = logging.getLogger(__name__)


class TokenBudgetError(RuntimeError):
    """작업 하나가 쓴 토큰이 JOB_TOKEN_LIMIT를 넘었다. 큰 문서나 재시도 폭주가 그대로 비용이 되지 않게 멈춘다."""


def _model(model_id: str) -> ModelConfig | None:
    models = get_models()
    return next(
        (m for m in (models.reading, models.interpret, models.agent) if m.model_id == model_id),
        None,
    )


class Meter:
    """Bedrock 클라이언트를 감싸 Converse 사용량(토큰 · 추정 비용)을 센다. 클라이언트가 없으면 처음 부를 때 만든다."""

    def __init__(self, client: Any = None) -> None:
        self._client = client
        self.input = 0
        self.output = 0
        self.cost = 0.0
        self.note = ""

    def converse(self, **kw: Any) -> dict[str, Any]:
        self._client = self._client or bedrock_client()
        resp = self._client.converse(**kw)
        usage = resp.get("usage", {})
        tokens_in, tokens_out = usage.get("inputTokens", 0), usage.get("outputTokens", 0)
        self.input += tokens_in
        self.output += tokens_out
        model = _model(kw.get("modelId", ""))
        self.cost += (model.cost_usd(tokens_in, tokens_out) if model else None) or 0.0
        return resp


@contextmanager
def metered(ev: Event, bedrock: Any, what: str, *, step: str = "parse") -> Iterator[Meter]:
    """Bedrock 호출 묶음 하나를 계량한다.

    시작 전에 작업 토큰 상한을 본다. 끝나면 쓴 토큰을 작업 tokens에 더하고(식 안의 덧셈이라 동시 호출끼리
    잃지 않음) 작업 기록에 한 줄 남긴다. 실패해도 이미 쓴 토큰과 오류 줄은 남긴다."""
    used = (get_job(ev.job_id) or {}).get("tokens") or {}
    if used.get("input", 0) + used.get("output", 0) >= JOB_TOKEN_LIMIT:
        raise TokenBudgetError(f"작업 토큰 상한({JOB_TOKEN_LIMIT:,})을 넘어 {what}을 멈춥니다")
    meter = Meter(bedrock)
    try:
        yield meter
    except Exception as exc:
        _record(ev, meter, step, "error", f"{what} 실패: {type(exc).__name__}")
        raise
    _record(
        ev,
        meter,
        step,
        "info",
        f"{what} — {meter.note} · 토큰 입력 {meter.input} · 출력 {meter.output}",
    )


def _record(ev: Event, meter: Meter, step: str, level: str, message: str) -> None:
    log.info(
        message,
        extra={
            "jobId": ev.job_id,
            "inputTokens": meter.input,
            "outputTokens": meter.output,
            "costUsd": round(meter.cost, 6),
        },
    )
    if meter.input or meter.output:
        add_job_tokens(ev.job_id, meter.input, meter.output, cost_usd=meter.cost)
    add_job_log(ev.job_id, step, level, message)
