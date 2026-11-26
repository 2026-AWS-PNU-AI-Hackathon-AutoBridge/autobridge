"""AgentCore Runtime 호출 — 수리(Repair 단계 Lambda) · 운영(경보 Lambda · ai-api 대화)이 함께 쓴다.

target이 http(s) 주소면 로컬 Runtime 컨테이너의 /invocations, 아니면 Runtime ARN(invoke_agent_runtime).
"""

from __future__ import annotations

import json
import urllib.request
import uuid
from typing import Any

from botocore.config import Config

from autobridge_ai.settings import Settings, get_settings
from autobridge_ai.store import client

# Agent 상한(120초) + 시작 시험 · 마지막 모델 호출이 끝나기를 기다리는 여유. 경보 Lambda(240초) 안
RUNTIME_WAIT_S = 180
# 응답을 못 받고 끊긴 호출을 botocore가 몰래 몇 번씩 다시 보내면 Agent가 겹쳐 돈다 — 재시도는 1번만
_CONFIGS: dict[int, Config] = {}


def _config(read_timeout: int) -> Config:
    if read_timeout not in _CONFIGS:
        _CONFIGS[read_timeout] = Config(
            read_timeout=read_timeout,
            connect_timeout=10,
            retries={"mode": "standard", "total_max_attempts": 2},
        )
    return _CONFIGS[read_timeout]


def invoke_runtime(
    target: str,
    payload: dict[str, Any],
    *,
    timeout_s: int = RUNTIME_WAIT_S,
    session_id: str | None = None,
    settings: Settings | None = None,
) -> dict[str, Any]:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if target.startswith(("http://", "https://")):
        req = urllib.request.Request(  # noqa: S310 — 설정의 로컬 Runtime 주소만
            f"{target.rstrip('/')}/invocations",
            data=data,
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:  # noqa: S310
            return json.loads(resp.read())
    agentcore = client("bedrock-agentcore", settings or get_settings(), config=_config(timeout_s))
    resp = agentcore.invoke_agent_runtime(
        agentRuntimeArn=target,
        runtimeSessionId=session_id or f"autobridge-{uuid.uuid4().hex}",
        contentType="application/json",
        accept="application/json",
        payload=data,
    )
    return json.loads(resp["response"].read())
