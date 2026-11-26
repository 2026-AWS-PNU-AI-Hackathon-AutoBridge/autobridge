"""ai-api (`autobridge_ai.api.main:app`, 포트 8000) — I1~I8. 모든 실패는 Problem."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request

from autobridge_ai import CONTRACT_VERSION
from autobridge_ai.api import problem as problems
from autobridge_ai.api.problem import problem
from autobridge_ai.api.routers import devices, health, profiles, requests
from autobridge_ai.api.routers import local as local_routes
from autobridge_ai.api.services import ApiError, Services
from autobridge_ai.logs import configure_logging
from autobridge_ai.settings import get_settings

log = logging.getLogger(__name__)


def create_app(services: Services | None = None) -> FastAPI:
    """services가 없으면 wiring.build_services()로 실제 모듈을 연결한다 (시험은 가짜를 넣음).

    운영(env=aws)에서는 내부 토큰이 없으면 시작하지 않고, OpenAPI 문서 경로를 닫는다."""
    settings = get_settings()
    if not settings.is_local and settings.token() is None:
        raise RuntimeError("운영(AUTOBRIDGE_ENV=aws)에는 AUTOBRIDGE_INTERNAL_TOKEN이 필요합니다")
    if services is None:
        from autobridge_ai.api.wiring import build_services

        services = build_services(settings)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        yield
        shutdown = getattr(services.chat, "shutdown", None)
        if shutdown:  # 도는 대화 작업을 끝까지 기다림
            shutdown()

    local = settings.is_local  # 운영은 OpenAPI 문서 경로를 닫는다
    app = FastAPI(
        title="AutoBridge internal AI API",
        version=CONTRACT_VERSION,
        lifespan=lifespan,
        docs_url="/docs" if local else None,
        redoc_url="/redoc" if local else None,
        openapi_url="/openapi.json" if local else None,
    )
    app.state.services = services
    for module in (requests, profiles, devices, local_routes, health):
        app.include_router(module.router)
    problems.install(app, "ai-api")

    @app.exception_handler(ApiError)
    async def api_error(request: Request, exc: ApiError):
        return problem(request, exc.status, exc.code, exc.title, exc.detail)

    return app


def __getattr__(name: str) -> FastAPI:
    """`app`은 처음 쓸 때 만듭니다 (import만으로 AWS 클라이언트를 만들지 않게)."""
    if name == "app":
        configure_logging()
        globals()["app"] = application = create_app()
        return application
    raise AttributeError(name)
