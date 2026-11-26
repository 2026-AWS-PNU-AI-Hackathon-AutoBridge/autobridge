"""라우터가 기대는 서비스 모양(Protocol)과 오류. 실제 연결은 wiring.py, 시험은 가짜 서비스를 넣는다."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from autobridge_ai.contracts.internal_models import (
    ChatTask,
    FinalizeRequest,
    FinalizeResult,
    IdentifyRequest,
    IdentifyResult,
    Interpretation,
    InterpretRequest,
    LocalPipelineRequest,
    QuickTestRequest,
    QuickTestResult,
    VoiceRequest,
    VoiceResult,
)


class ApiError(Exception):
    """Problem(application/problem+json)으로 바뀌는 오류. code는 계약 Problem.code 목록."""

    def __init__(self, status: int, code: str, title: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail or title}")
        self.status, self.code, self.title, self.detail = status, code, title, detail


class Interpreter(Protocol):  # I1
    def interpret(self, req: InterpretRequest) -> Interpretation: ...


class Transcriber(Protocol):  # I2
    def transcribe(self, req: VoiceRequest) -> VoiceResult: ...


class Chat(Protocol):  # I3 — 202 뒤 백그라운드로 Agent를 부르고 autobridge_jobs에 답을 씀
    def start(self, task: ChatTask) -> None: ...


class Finalizer(Protocol):  # I4
    def finalize(self, req: FinalizeRequest) -> FinalizeResult: ...


class Identifier(Protocol):  # I5
    def identify(self, req: IdentifyRequest) -> IdentifyResult: ...


class QuickTester(Protocol):  # I6
    def quick_test(self, req: QuickTestRequest) -> QuickTestResult: ...


class LocalPipeline(Protocol):  # I7 (로컬 전용)
    def start(self, req: LocalPipelineRequest) -> None: ...


@dataclass
class Services:
    interpreter: Interpreter
    transcriber: Transcriber
    chat: Chat
    finalizer: Finalizer
    identifier: Identifier
    quick_tester: QuickTester
    local_pipeline: LocalPipeline | None = None  # 로컬(env=local)에서만
