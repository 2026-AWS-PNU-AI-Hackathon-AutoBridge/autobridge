"""서비스 실제 연결 — I1~I7 라우터가 부르는 구현을 설정으로 만든다."""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request

from autobridge_ai.api.chat import AgentChat
from autobridge_ai.api.interpret import BedrockInterpreter, TranscribeTranscriber
from autobridge_ai.api.services import ApiError, Services
from autobridge_ai.contracts.internal_models import (
    IdentifyRequest,
    IdentifyResult,
    LocalPipelineRequest,
    QuickTestRequest,
    QuickTestResult,
)
from autobridge_ai.core.generate import read_blocks
from autobridge_ai.core.names import display_model, display_vendor
from autobridge_ai.pipeline.alert import request_diagnosis
from autobridge_ai.settings import Settings, get_settings
from autobridge_ai.store import resource
from autobridge_ai.store.registry import RegistryFinalizer, registry_candidates
from autobridge_ai.store.s3 import profile_key, s3_client

log = logging.getLogger(__name__)

GATEWAY_TIMEOUT_S = 12  # I5 서버 제한 15초 안에서 게이트웨이 /identify를 기다림


class GatewayIdentifier:
    """I5 — 게이트웨이 HTTP /identify → 등록부와 비교해 candidates."""

    def __init__(self, settings: Settings, registry=None, post=None) -> None:
        self.settings, self.registry = settings, registry
        self.post = post or self._post

    def _post(self, body: dict) -> tuple[int, dict]:
        token = self.settings.token() or ""
        req = urllib.request.Request(  # noqa: S310 — 주소는 설정의 게이트웨이(http)만
            f"{self.settings.edge_url.rstrip('/')}/identify",
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json", "X-Internal-Token": token},
        )
        try:
            with urllib.request.urlopen(req, timeout=GATEWAY_TIMEOUT_S) as resp:  # noqa: S310
                return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as exc:
            return exc.code, {}

    def identify(self, req: IdentifyRequest) -> IdentifyResult:
        try:
            status, info = self.post(req.model_dump(by_alias=True, mode="json"))
        except (OSError, ValueError) as exc:
            log.warning("게이트웨이 /identify 호출 실패: %s", exc)
            raise ApiError(502, "UPSTREAM_AI_FAILED", "게이트웨이에 닿지 못했습니다.") from exc
        if status == 409:
            raise ApiError(409, "DEVICE_OFFLINE", "설비가 장치 식별에 답하지 않습니다.")
        if status == 400:
            raise ApiError(400, "VALIDATION_FAILED", "식별할 수 없는 주소입니다.")
        if status != 200:
            raise ApiError(502, "UPSTREAM_AI_FAILED", "게이트웨이 장치 식별 실패", f"HTTP {status}")
        if self.registry is None:
            s = self.settings
            self.registry = resource("dynamodb", s).Table(s.table("registry"))
        candidates = registry_candidates(self.registry, info["vendor"], info["model"])
        names = {"vendor": display_vendor(info["vendor"]), "model": display_model(info["model"])}
        return IdentifyResult.model_validate(info | names | {"candidates": candidates})


class TwinQuickTester:
    """I6 — 확정 프로파일(S3)을 시험장 가상 미터(twin)로 시험."""

    def __init__(self, settings: Settings, s3=None) -> None:
        self.settings, self.s3 = settings, s3 or s3_client(settings)

    def quick_test(self, req: QuickTestRequest) -> QuickTestResult:
        from autobridge_ai.twin.run_twin_test import run_twin_test

        key = profile_key(req.profile_id, req.version)
        try:
            body = self.s3.get_object(Bucket=self.settings.bucket, Key=key)["Body"].read()
        except self.s3.exceptions.NoSuchKey as exc:
            raise ApiError(404, "NOT_FOUND", "프로파일이 없습니다.", key) from exc
        try:
            out = run_twin_test(json.loads(body)).for_agent()
        except ValueError as exc:  # 핵심 값이 없는 프로파일 등 — 문구는 코드가 만든 것
            raise ApiError(409, "CONFLICT", "시험할 수 없는 프로파일입니다.", str(exc)) from exc
        return QuickTestResult(passed=out["passed"], total=out["total"], failed=out["failed"])


class LocalRunner:
    """I7 — pipeline/local_runner.start_pipeline (백그라운드, 요청은 바로 202). 로컬 전용."""

    def __init__(self, runner=None) -> None:
        self.runner = runner  # start_pipeline을 가진 객체 (없으면 pipeline.local_runner)

    def start(self, req: LocalPipelineRequest) -> None:
        runner = self.runner
        if runner is None:
            from autobridge_ai.pipeline import local_runner as runner
        runner.start_pipeline(req.model_dump(by_alias=True, mode="json"))


def build_services(settings: Settings | None = None) -> Services:
    s = settings or get_settings()
    return Services(
        interpreter=BedrockInterpreter(s),
        transcriber=TranscribeTranscriber(s),
        # I3: 작업 대화 · 새 진단은 바로, 설비 대화는 운영 Agent Runtime이 있을 때만 (없으면 501)
        chat=AgentChat(s, request_diagnosis if s.ops_runtime_arn else None),
        finalizer=RegistryFinalizer(s, read_blocks=read_blocks),
        identifier=GatewayIdentifier(s),
        quick_tester=TwinQuickTester(s),
        local_pipeline=LocalRunner() if s.is_local else None,
    )
