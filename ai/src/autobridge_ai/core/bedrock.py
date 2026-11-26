"""Bedrock Converse 구조화 출력 호출 하나 (읽기 · 해석이 함께 씀).

재시도는 boto3 adaptive 한 곳에서만 한다 (docs/ai/architecture.md 2절). 호출마다 토큰 · 지연 · 추정 비용을
JSON 한 줄 로그로 남긴다 (evaluation이 이 줄을 모아 측정에 씀).
"""

from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass
from typing import Any

from botocore.config import Config

from autobridge_ai.settings import ModelConfig, Settings, get_settings
from autobridge_ai.store import client as _client

log = logging.getLogger(__name__)

# 파이프라인 기본 — Haiku 16384 토큰 출력이 이 안에 끝남 (같은 출력을 Sonnet으로 부르면 2분을 넘을 수 있음)
READ_TIMEOUT_S = 120
# 사람이 기다리는 호출(I1 요청 이해 · 작업 대화) — Spring이 22초에 끊으므로 그 안에서 끝내고 재시도하지 않음
INTERACTIVE_TIMEOUT_S = 15
_CONFIGS: dict[tuple[int, int], Config] = {}


def _config(read_timeout: int, total_attempts: int) -> Config:
    """total_attempts는 첫 호출을 포함한 횟수 (1이면 재시도 없음)."""
    key = (read_timeout, total_attempts)
    if key not in _CONFIGS:
        _CONFIGS[key] = Config(
            retries={"total_max_attempts": total_attempts, "mode": "adaptive"},
            read_timeout=read_timeout,
            connect_timeout=5 if total_attempts > 1 else 3,
        )
    return _CONFIGS[key]


def bedrock_client(settings: Settings | None = None, *, read_timeout: int = READ_TIMEOUT_S):
    """긴 출력(Sonnet · 큰 max_tokens)을 부르는 쪽은 read_timeout을 늘려 받는다 (측정은 900초).
    같은 설정이면 같은 클라이언트를 다시 쓴다."""
    return _client("bedrock-runtime", settings or get_settings(), config=_config(read_timeout, 4))


def interactive_client(settings: Settings | None = None):
    """I1 · I3 작업 대화용 — 짧은 read_timeout · 재시도 없음."""
    return _client(
        "bedrock-runtime", settings or get_settings(), config=_config(INTERACTIVE_TIMEOUT_S, 1)
    )


@dataclass(frozen=True)
class ConverseResult:
    data: dict[str, Any] | None  # 틀(JSON 객체)에 맞으면 값, 아니면 None
    stop_reason: str
    error: str | None  # None이면 성공. "max_tokens" 또는 JSON 오류 내용
    usage: dict[str, int]


def converse_json(
    model: ModelConfig,
    *,
    system: str,
    content: list[dict[str, Any]],
    schema: dict[str, Any],
    schema_name: str,
    step: str,
    client=None,
) -> ConverseResult:
    """Converse + outputConfig.textFormat(json_schema). 응답 글자를 JSON 객체로 읽어 돌려줍니다."""
    client = client or bedrock_client()
    started = time.monotonic()
    extra = {"additionalModelRequestFields": f} if (f := model.request_fields()) else {}
    resp = client.converse(
        modelId=model.model_id,
        system=[{"text": system}],
        messages=[{"role": "user", "content": content}],
        inferenceConfig=model.inference_config(),
        outputConfig={
            "textFormat": {
                "type": "json_schema",
                "structure": {"jsonSchema": {"schema": json.dumps(schema), "name": schema_name}},
            }
        },
        **extra,
    )
    stop = resp.get("stopReason", "")
    usage = resp.get("usage", {})
    text = "".join(b.get("text", "") for b in resp["output"]["message"]["content"])
    data, error = None, None
    if stop == "max_tokens":
        error = "max_tokens"
    else:
        try:
            data = json.loads(text)
        except json.JSONDecodeError as exc:
            error = f"JSON이 아님: {exc}"
        if data is not None and not isinstance(data, dict):
            data, error = None, "JSON 객체가 아님"
    cost = model.cost_usd(usage.get("inputTokens", 0), usage.get("outputTokens", 0))
    log.info(
        json.dumps(
            {
                "step": step,
                "modelId": model.model_id,
                "inputTokens": usage.get("inputTokens", 0),
                "outputTokens": usage.get("outputTokens", 0),
                "costUsd": None if cost is None else round(cost, 6),
                "cacheReadTokens": usage.get("cacheReadInputTokens", 0),
                "cacheWriteTokens": usage.get("cacheWriteInputTokens", 0),
                "latencyMs": int((time.monotonic() - started) * 1000),
                "stopReason": stop,
                "schemaOk": error is None,
            }
        )
    )
    return ConverseResult(data=data, stop_reason=stop, error=error, usage=usage)
