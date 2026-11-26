"""I8 상태 — 토큰 없이 (ECS 상태 확인용)."""

from fastapi import APIRouter

from autobridge_ai import CONTRACT_VERSION, build_version
from autobridge_ai.contracts.internal_models import Health, Status

router = APIRouter()


@router.get("/health", response_model=Health, operation_id="I8")
def health() -> Health:
    return Health(status=Status.ok, version=build_version(), contract=CONTRACT_VERSION)
