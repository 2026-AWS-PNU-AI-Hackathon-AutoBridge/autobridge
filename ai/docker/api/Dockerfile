# ai-api (FastAPI · amd64) — :8000. 베이스 이미지는 digest로 고정(태그는 읽기용)
FROM python:3.13-slim-bookworm@sha256:a5a7017efc5969e00ae2b91c8eb0631049a569652aa4ffc4501769049ae45c72 AS build
COPY --from=ghcr.io/astral-sh/uv:0.13@sha256:d3b601f0c7b118bc1753febf7c41cc80981df678445e0254284eecf84db79a7d /uv /bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=0
WORKDIR /app
COPY pyproject.toml uv.lock README.md ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src/ src/
RUN uv sync --frozen --no-dev --no-editable

FROM python:3.13-slim-bookworm@sha256:a5a7017efc5969e00ae2b91c8eb0631049a569652aa4ffc4501769049ae45c72
# 실행에는 pip가 필요 없음 — pip가 묶어 둔 옛 urllib3 · msgpack · setuptools를 trivy가 HIGH로 잡음
RUN python -m pip uninstall -y -q pip && useradd --system --uid 10001 app
WORKDIR /app
COPY --from=build /app/.venv /app/.venv
COPY config/ config/
ARG BUILD_SHA=""
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1 AUTOBRIDGE_BUILD_SHA=$BUILD_SHA
USER app
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=2)"]
# 종료 신호 뒤 도는 요청 · 대화 작업을 20초까지 기다림 (api/serve.py)
CMD ["python", "-m", "autobridge_ai.api.serve"]
