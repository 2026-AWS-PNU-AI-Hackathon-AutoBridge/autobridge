"""AgentCore Runtime — 수리 · 운영 Agent 한 이미지 (/invocations · /ping, 0.0.0.0:8080, arm64).

payload에 jobId가 있으면 수리 1회(RepairRequest, 부르는 쪽은 Repair 단계 Lambda), 없으면 운영 Agent
({deviceId, prompt, …}, 부르는 쪽은 경보 Lambda · ai-api 대화). 수리 횟수는 파이프라인이 세어 넘기고
이 코드가 상한을 넘으면 거절한다. 도구 호출마다 autobridge_traces에 Span을 쓴다.
"""

from __future__ import annotations

import time
from typing import Any

from bedrock_agentcore.runtime import BedrockAgentCoreApp
from pydantic import BaseModel, ConfigDict, Field

from autobridge_ai.agents import ops_agent
from autobridge_ai.agents.repair_agent import MAX_ATTEMPTS, run_attempt
from autobridge_ai.logs import configure_logging
from autobridge_ai.store.dynamodb import put_traces
from autobridge_ai.store.s3 import read_page_text

configure_logging()
app = BedrockAgentCoreApp()


class RepairRequest(BaseModel):
    """수리 1회 입력 — Repair Lambda → Runtime 사이에서만 쓰는 모양 (docs/ai/features/repair-agent.md 3절)."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    job_id: str = Field(alias="jobId")
    attempt: int = Field(ge=1, le=MAX_ATTEMPTS)
    # 쪽 글자 pages/{docKey}/p{n}.txt (doc 없는 작업은 null)
    doc_key: str | None = Field(alias="docKey")
    profile: dict[str, Any]  # ProfileDoc (camelCase)
    history: list[dict[str, Any]] = []  # 앞 시도의 patch {pointId, field, before, after}


def handle(payload: dict, model=None) -> dict:
    """같은 수리(jobId · attempt)를 다시 불러도(호출 쪽 재시도) 실패하지 않게, 늦게 시작한 실행이 Span을
    덮어쓴다. 앞 실행이 아직 돌고 있으면 그쪽 기록이 조건에 걸려 그 실행은 멈춘다 (put_traces run_ms)."""
    req = RepairRequest.model_validate(payload)
    run_ms = int(time.time() * 1000)
    result = run_attempt(
        req.profile,
        req.attempt,
        lambda page: None if req.doc_key is None else read_page_text(req.doc_key, page),
        model=model,
        record=lambda item: put_traces(req.job_id, req.attempt, [item], {}, run_ms=run_ms),
        history=req.history,
    )
    return {
        "jobId": req.job_id,
        "attempt": result.attempt,
        "passed": result.passed,
        "stop": result.stop,
        "failure": result.failure,
        "patch": result.patch,
        "evidence": result.evidence,
        "retest": result.retest,
        "changes": result.changes,
        "profile": result.profile,
        "usage": result.usage,  # 수리 단계가 작업 tokens · costUsd에 더함
    }


@app.entrypoint
def invoke(payload: dict) -> dict:
    return handle(payload) if "jobId" in payload else ops_agent.entrypoint(payload)


if __name__ == "__main__":
    app.run()
