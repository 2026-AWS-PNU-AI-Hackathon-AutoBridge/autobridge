# 파이프라인 Lambda (단계 핸들러 + autobridge-alert, amd64) — 핸들러만 다름(CDK가 cmd로 지정)
FROM public.ecr.aws/lambda/python:3.13@sha256:acb9955991db82a4a68d5189725276db3a3b1e45b6b52f879c9c1c08fdeb5ff9 AS build
COPY --from=ghcr.io/astral-sh/uv:0.13@sha256:d3b601f0c7b118bc1753febf7c41cc80981df678445e0254284eecf84db79a7d /uv /bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=0
WORKDIR /build
COPY pyproject.toml uv.lock README.md ./
COPY src/ src/
RUN uv export --frozen --no-dev --no-editable --no-emit-project -o requirements.txt \
    && uv pip install --no-cache --target /build/site -r requirements.txt \
    && uv pip install --no-cache --no-deps --target /build/site .

FROM public.ecr.aws/lambda/python:3.13@sha256:acb9955991db82a4a68d5189725276db3a3b1e45b6b52f879c9c1c08fdeb5ff9
# 고정한 베이스 위에 OS 보안 패치만 더함 — 베이스 릴리스 뒤에 나온 rpm 수정을 trivy 검사 전에 반영.
# 같은 커밋이라도 빌드 날짜에 따라 패치가 달라질 수 있어, 베이스 digest를 정기적으로 올려 차이를 줄인다
RUN dnf -y upgrade --releasever=latest --refresh && dnf clean all && rm -rf /var/cache/dnf \
    && python -m pip uninstall -y -q pip
COPY --from=build /build/site ${LAMBDA_TASK_ROOT}
COPY config/ ${LAMBDA_TASK_ROOT}/config/
ARG BUILD_SHA=""
ENV AUTOBRIDGE_BUILD_SHA=$BUILD_SHA
USER nobody
# 기본 핸들러는 첫 단계. Lambda마다 CDK가 handlers.<이름>(inspect · parse · … · fail · alert · regression)으로 바꿈
CMD ["autobridge_ai.pipeline.handlers.inspect"]
