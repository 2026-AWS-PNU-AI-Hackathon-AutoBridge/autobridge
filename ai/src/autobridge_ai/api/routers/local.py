"""I7 로컬 파이프라인 — Step Functions 대신 같은 단계를 차례로 실행 (AUTOBRIDGE_ENV=local에서만)."""

from fastapi import APIRouter, Depends, Response

from autobridge_ai.api.dependencies import ServicesDep, check_internal_token
from autobridge_ai.api.services import ApiError
from autobridge_ai.contracts.internal_models import LocalPipelineRequest
from autobridge_ai.settings import get_settings


def require_local() -> None:
    """운영에서는 경로가 없는 것처럼 404 — 토큰을 가진 호출자라도 파이프라인을 직접 돌리지 못하게."""
    if not get_settings().is_local:
        raise ApiError(404, "NOT_FOUND", "요청을 처리할 수 없습니다.")


router = APIRouter(
    prefix="/v1/local", dependencies=[Depends(require_local), Depends(check_internal_token)]
)


@router.post("/pipeline", status_code=202, response_class=Response, operation_id="I7")
def local_pipeline(body: LocalPipelineRequest, services: ServicesDep):
    if services.local_pipeline is None:
        raise ApiError(404, "NOT_FOUND", "요청을 처리할 수 없습니다.")
    services.local_pipeline.start(body)
    return Response(status_code=202)
