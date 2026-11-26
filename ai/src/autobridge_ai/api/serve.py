"""`python -m autobridge_ai.api.serve` — ai-api를 :8000에서 띄운다 (이미지 CMD).

uvicorn 자체 로그 설정을 끄고(log_config=None) 루트의 JSON 로그로 모은다. 종료 신호를 받으면 도는 요청 ·
대화 작업을 기다린다(ECS stopTimeout 안)."""

from __future__ import annotations

import os

import uvicorn

from autobridge_ai.logs import configure_logging

PORT = 8000
GRACEFUL_SHUTDOWN_S = 20


def main() -> None:
    configure_logging()
    host = os.environ.get("AUTOBRIDGE_API_HOST", "0.0.0.0")  # noqa: S104 — 컨테이너 안에서 받음
    uvicorn.run(
        "autobridge_ai.api.main:app",
        host=host,
        port=PORT,
        log_config=None,
        timeout_graceful_shutdown=GRACEFUL_SHUTDOWN_S,
    )


if __name__ == "__main__":
    main()
