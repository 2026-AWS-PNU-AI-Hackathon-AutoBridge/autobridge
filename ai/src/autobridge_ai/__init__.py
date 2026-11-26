"""AutoBridge AI — ai-api · 파이프라인 · Agent 2개 · 게이트웨이 · 가상 미터."""

from __future__ import annotations

import os
from importlib.metadata import PackageNotFoundError, version

CONTRACT_VERSION = (
    "1.8.1"  # /health가 알리는 계약 버전 (docs/contracts/ 기준) — ai-api · 게이트웨이 공통
)


def build_version() -> str:
    """패키지 버전 + 이미지 빌드의 git 커밋(AUTOBRIDGE_BUILD_SHA) — 배포본을 /health로 구분한다."""
    try:
        base = version("autobridge-ai")
    except PackageNotFoundError:
        base = "0.0.0"
    sha = os.environ.get("AUTOBRIDGE_BUILD_SHA", "").strip()
    return f"{base}+{sha[:12]}" if sha else base
