"""Problem(RFC 9457) 응답 — ai-api와 게이트웨이가 같은 모양 · 같은 오류 처리기를 쓴다.

모든 응답에 `X-Request-Id`를 붙인다(받은 값 그대로, 없으면 새로 만듦). 요청 값 오류는 400
`VALIDATION_FAILED`, 프레임워크 HTTP 오류(없는 경로 · 메서드)는 상태에 맞는 code, 처리하지 못한 예외는 500
`INTERNAL`이 된다.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

log = logging.getLogger(__name__)

PROBLEM_TYPE = "https://autobridge.dev/problems/"
HTTP_CODES = {
    400: "VALIDATION_FAILED",
    401: "UNAUTHENTICATED",
    404: "NOT_FOUND",
    405: "NOT_FOUND",
    409: "CONFLICT",
}


def request_id(request: Request) -> str:
    """X-Request-Id — 받은 값을 그대로, 없으면 새로 만든다 (응답 헤더 · Problem.requestId)."""
    if not getattr(request.state, "request_id", None):
        request.state.request_id = request.headers.get("X-Request-Id") or str(uuid.uuid4())
    return request.state.request_id


def problem(request: Request, status: int, code: str, title: str, detail: str = "") -> JSONResponse:
    rid = request_id(request)
    body = {
        "type": PROBLEM_TYPE + code.lower().replace("_", "-"),
        "title": title,
        "status": status,
        "detail": detail,
        "instance": request.url.path,
        "code": code,
        "requestId": rid,
    }
    return JSONResponse(
        body, status, headers={"X-Request-Id": rid}, media_type="application/problem+json"
    )


def field_errors(errors: list[dict]) -> str:
    """Pydantic 검증 오류 → `칸.경로: 메시지; …` 한 줄 (body 접두사는 뺀다)."""
    return "; ".join(
        f"{'.'.join(str(p) for p in e['loc'] if p != 'body')}: {e['msg']}" for e in errors
    )


def install(app: FastAPI, service: str) -> None:
    """요청 ID 미들웨어와 공통 오류 처리기를 붙인다. service는 로그에 남길 이름."""

    @app.middleware("http")
    async def pass_request_id(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        response = await call_next(request)
        response.headers["X-Request-Id"] = request_id(request)
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, exc: RequestValidationError) -> JSONResponse:
        detail = field_errors(list(exc.errors()))
        return problem(request, 400, "VALIDATION_FAILED", "요청 값이 틀립니다.", detail)

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, exc: HTTPException) -> JSONResponse:
        code = HTTP_CODES.get(exc.status_code, "INTERNAL")
        return problem(request, exc.status_code, code, "요청을 처리할 수 없습니다.")

    @app.exception_handler(Exception)
    async def unexpected(request: Request, exc: Exception) -> JSONResponse:
        log.exception("%s 처리 실패 requestId=%s", service, request_id(request))
        return problem(request, 500, "INTERNAL", "서버 내부 오류입니다.")
