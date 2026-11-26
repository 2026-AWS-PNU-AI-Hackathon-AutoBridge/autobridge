"""DynamoDB · S3 저장. 테이블은 자기 칸만 UpdateItem, S3는 계약의 경로표대로 쓴다.

boto3 클라이언트 · resource는 프로세스당 한 번 만들어 다시 쓴다 — Lambda 한 번에 수십 번 만들면 자격 증명 ·
끝점 해석이 반복된다. 기본 세션은 여러 스레드에서 동시에 만들면 안전하지 않아 잠금 안에서 새 세션으로 만든다.
"""

from __future__ import annotations

import functools
import threading
from typing import Any

from boto3.session import Session
from botocore.config import Config

from autobridge_ai.settings import Settings, get_settings

# Throttling 재시도는 boto3 한 곳에서만
BOTO_CONFIG = Config(retries={"mode": "adaptive", "max_attempts": 3}, connect_timeout=5)
_LOCK = threading.Lock()


@functools.cache
def _make(kind: str, service: str, kwargs: tuple[tuple[str, Any], ...], config: Config) -> Any:
    return getattr(Session(), kind)(service, config=config, **dict(kwargs))


def _get(kind: str, service: str, settings: Settings | None, config: Config | None) -> Any:
    s = settings or get_settings()
    if service in ("s3", "dynamodb"):
        kwargs = s.store_kwargs(service)
    else:
        kwargs = {"region_name": s.aws_region}
    with _LOCK:
        return _make(kind, service, tuple(sorted(kwargs.items())), config or BOTO_CONFIG)


def client(service: str, settings: Settings | None = None, *, config: Config | None = None):
    """설정의 리전 · 로컬 주소로 만든 boto3 클라이언트 (같은 인자면 같은 객체)."""
    return _get("client", service, settings, config)


def resource(service: str, settings: Settings | None = None, *, config: Config | None = None):
    return _get("resource", service, settings, config)


def clear_clients() -> None:
    """만들어 둔 클라이언트를 버린다 (설정 · 자격 증명을 바꾼 시험이 씀)."""
    with _LOCK:
        _make.cache_clear()
