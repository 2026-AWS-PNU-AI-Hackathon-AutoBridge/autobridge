"""I4 프로파일 확정."""

from fastapi import APIRouter, Depends

from autobridge_ai.api.dependencies import ServicesDep, check_internal_token
from autobridge_ai.contracts.internal_models import FinalizeRequest, FinalizeResult

router = APIRouter(prefix="/v1", dependencies=[Depends(check_internal_token)])


@router.post("/profiles/finalize", response_model=FinalizeResult, operation_id="I4")
def finalize(body: FinalizeRequest, services: ServicesDep):
    return services.finalizer.finalize(body)
