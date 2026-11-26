"""FastAPI 의존성 — X-Internal-Token 검사 · 서비스 꺼내기."""

from __future__ import annotations

import hmac
from typing import Annotated

from fastapi import Depends, Header, Request

from autobridge_ai.api.services import ApiError, Services
from autobridge_ai.settings import get_settings


def check_internal_token(
    x_internal_token: Annotated[str | None, Header(alias="X-Internal-Token")] = None,
) -> None:
    """토큰이 설정과 다르면 401. 설정 토큰이 비어 있으면 로컬만 통과, 그 밖에서는 모두 거절."""
    settings = get_settings()
    expected = settings.token()
    if expected is None and settings.is_local:
        return
    if not expected or not hmac.compare_digest(x_internal_token or "", expected):
        raise ApiError(401, "UNAUTHENTICATED", "내부 토큰이 맞지 않습니다.")


def get_services(request: Request) -> Services:
    return request.app.state.services


ServicesDep = Annotated[Services, Depends(get_services)]
