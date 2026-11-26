"""I1 요청 이해 · I2 받아쓰기 · I3 대화 시작."""

from fastapi import APIRouter, Depends, Response

from autobridge_ai.api.dependencies import ServicesDep, check_internal_token
from autobridge_ai.contracts.internal_models import (
    ChatTask,
    Interpretation,
    InterpretRequest,
    VoiceRequest,
    VoiceResult,
)

router = APIRouter(prefix="/v1", dependencies=[Depends(check_internal_token)])


@router.post("/interpret", response_model=Interpretation, operation_id="I1")
def interpret(body: InterpretRequest, services: ServicesDep):
    return services.interpreter.interpret(body)


@router.post("/transcribe", response_model=VoiceResult, operation_id="I2")
def transcribe(body: VoiceRequest, services: ServicesDep):
    return services.transcriber.transcribe(body)


@router.post("/chat", status_code=202, response_class=Response, operation_id="I3")
def chat(body: ChatTask, services: ServicesDep) -> Response:
    """202(본문 없음) — 답은 Agent가 autobridge_jobs(result · status)에 직접 씁니다."""
    services.chat.start(body)
    return Response(status_code=202)
