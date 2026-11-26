"""수리 · 운영 Agent가 함께 쓰는 Bedrock 모델 (config/models.yaml의 agent)."""

from __future__ import annotations

from typing import Any

from botocore.config import Config
from strands.models import Model
from strands.models.bedrock import BedrockModel

from autobridge_ai.settings import get_models, get_settings

# 모델 호출 한 번이 Agent 상한(120초) 안에 끝나게 — 4096 토큰 출력은 1분 안. 재시도는 1번만
MODEL_READ_TIMEOUT_S = 60
AGENT_BOTO_CONFIG = Config(
    read_timeout=MODEL_READ_TIMEOUT_S,
    connect_timeout=5,
    retries={"mode": "adaptive", "total_max_attempts": 2},
)


def build_model() -> Model:
    """temperature는 설정에 있을 때만 넣는다."""
    cfg = get_models().agent
    config: BedrockModel.BedrockConfig = {"model_id": cfg.model_id, "max_tokens": cfg.max_tokens}
    if cfg.temperature is not None:
        config["temperature"] = cfg.temperature
    return BedrockModel(
        region_name=get_settings().aws_region, boto_client_config=AGENT_BOTO_CONFIG, **config
    )


def agent_usage(usage: Any) -> dict[str, int]:
    """Strands accumulated_usage → 작업 tokens 모양 {input, output}."""
    return {"input": int(usage.get("inputTokens", 0)), "output": int(usage.get("outputTokens", 0))}
