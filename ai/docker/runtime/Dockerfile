# AgentCore Runtime — 수리 · 운영 Agent 한 이미지 (/invocations · /ping :8080, arm64 — docker buildx build --platform linux/arm64)
# payload에 jobId가 있으면 수리, 없으면 운영 (Runtime 2개가 같은 이미지를 씀)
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
# DOCKER_CONTAINER: BedrockAgentCoreApp.run()이 0.0.0.0:8080에 붙게 함 (Runtime이 이 포트로 부름)
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1 DOCKER_CONTAINER=1 AUTOBRIDGE_BUILD_SHA=$BUILD_SHA
USER app
EXPOSE 8080
CMD ["python", "-m", "autobridge_ai.runtime.app"]
