"""DynamoDB 값 ↔ JSON 값, 시각 글자 — 저장소 · API가 같은 모양을 쓰게 한 곳에 둔다."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any


def to_ddb(value: Any) -> Any:
    """JSON 값 → DynamoDB 값 (실수는 Decimal)."""
    return json.loads(json.dumps(value), parse_float=Decimal)


def plain(value: Any) -> Any:
    """DynamoDB 값 → JSON 값 (Decimal → int · float)."""
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, dict):
        return {k: plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [plain(v) for v in value]
    return value


def iso_ms(at: datetime) -> str:
    """기록 시각 칸(updatedAt · checkedAt · ts 등) — UTC 밀리초 Z (예: 2026-11-21T05:30:00.000Z)."""
    return at.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def iso_s(at: datetime) -> str:
    """초 단위 UTC Z (Telemetry · Shadow · 알림 ts와 같은 모양)."""
    return at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def iso_us(at: datetime) -> str:
    """정렬 키로 쓰는 시각 — UTC 마이크로초 Z. 모두 같은 길이라 글자순 = 시간순."""
    return at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
