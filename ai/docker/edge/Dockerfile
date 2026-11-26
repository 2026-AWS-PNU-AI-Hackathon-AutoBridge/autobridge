# 게이트웨이 edge-gateway (Modbus 폴링 · MQTT · Shadow · /identify, amd64) — HTTP :8090 (docs/ai/features/edge-meter.md)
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
# /data: 로컬 Shadow 파일 · 명령 실행 기록 볼륨 (AUTOBRIDGE_LOCAL_SHADOW_FILE)
RUN python -m pip uninstall -y -q pip && useradd --system --uid 10001 app \
    && mkdir -p /data && chown app /data
WORKDIR /app
COPY --from=build /app/.venv /app/.venv
COPY config/ config/
ARG BUILD_SHA=""
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1 AUTOBRIDGE_BUILD_SHA=$BUILD_SHA
USER app
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8090/health', timeout=2)"]
CMD ["python", "-m", "autobridge_ai.edge.main"]
