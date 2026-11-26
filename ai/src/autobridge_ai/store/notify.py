"""제어 제안 알림 (E5 type=approval) — 운영 Agent가 승인 대기 제어를 만들면 1건.

승인 · 거절 알림(control_approved · control_rejected)은 Spring(E4)이 씁니다. 알림을 못 써도 제안은
그대로 둡니다 (알림은 보조 — 제안은 E3 승인 대기열에 이미 있음).
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime

from botocore.exceptions import BotoCoreError, ClientError

from autobridge_ai.store.ops import DuplicateError, OpsStore, iso_us, ulid

log = logging.getLogger(__name__)


def proposal_notification(
    site: str, device_id: str, name: str, command: str, reason: str, now: datetime
) -> dict:
    """알림 1건 — 계약 NotificationList 항목 + 키(site · sk = 시각#id)."""
    ts = iso_us(now)
    ntf_id = f"ntf_{ulid(int(now.timestamp() * 1000))}"
    return {
        "site": site,
        "sk": f"{ts}#{ntf_id}",
        "notificationId": ntf_id,
        "ts": ts,
        "type": "approval",
        "deviceId": device_id,
        "jobId": None,
        "title": f"{name} · 제어 제안: {command}",
        "body": reason,
        "linkScreen": "control",
    }


def notify_proposal(
    store: OpsStore, device_id: str, command: str, reason: str, now: datetime | None = None
) -> dict | None:
    """approval 알림을 autobridge_notifications에 씀. 실패하면 로그만 남기고 None."""
    now = now or datetime.now(UTC)
    try:
        device = store.device(device_id) or {}
        name = device.get("name") or device_id
        item = proposal_notification(store.settings.site, device_id, name, command, reason, now)
        return store.create("notifications", item, now_s=int(now.timestamp()))
    except (ClientError, BotoCoreError, DuplicateError) as exc:
        log.warning("%s 제어 제안 알림을 쓰지 못함: %s", device_id, exc)
        return None
