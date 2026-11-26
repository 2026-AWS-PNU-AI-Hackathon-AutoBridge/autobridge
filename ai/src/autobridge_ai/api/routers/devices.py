"""I5 장치 인식 · I6 빠른 시험."""

from fastapi import APIRouter, Depends

from autobridge_ai.api.dependencies import ServicesDep, check_internal_token
from autobridge_ai.contracts.internal_models import (
    IdentifyRequest,
    IdentifyResult,
    QuickTestRequest,
    QuickTestResult,
)

router = APIRouter(prefix="/v1/devices", dependencies=[Depends(check_internal_token)])


@router.post("/identify", response_model=IdentifyResult, operation_id="I5")
def identify(body: IdentifyRequest, services: ServicesDep):
    return services.identifier.identify(body)


@router.post("/quick-test", response_model=QuickTestResult, operation_id="I6")
def quick_test(body: QuickTestRequest, services: ServicesDep):
    return services.quick_tester.quick_test(body)
