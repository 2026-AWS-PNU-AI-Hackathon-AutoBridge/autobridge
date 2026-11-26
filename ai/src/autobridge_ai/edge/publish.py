"""Telemetry 발행 — AWS는 IoT Core 주제, 로컬은 DynamoDB autobridge_telemetry(+ 경보 처리 직접 호출)."""

from __future__ import annotations

import json
import logging
import threading
from collections.abc import Callable
from decimal import Decimal

from botocore.exceptions import ClientError

log = logging.getLogger(__name__)

TOPIC = "autobridge/{site}/{device_id}/telemetry"  # QoS 0
TTL_S = 86400  # IoT 규칙과 같음: ttl = tsMs/1000 + 86400


class DynamoTelemetry:
    """로컬 발행 — IoT 규칙 대신 autobridge_telemetry에 Telemetry 칸 + ttl을 그대로 쓴다."""

    def __init__(self, table) -> None:
        self.table = table

    def publish(self, telemetry: dict) -> None:
        item = json.loads(json.dumps(telemetry), parse_float=Decimal)
        item["ttl"] = telemetry["tsMs"] // 1000 + TTL_S
        try:
            self.table.put_item(Item=item, ConditionExpression="attribute_not_exists(tsMs)")
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise


class LocalAlert:
    """로컬 발행 뒤 IoT 규칙 대신 경보 처리(pipeline/alert.handle)를 부른다 — 경보 비트가 켜졌거나 값이
    범위를 벗어난 Telemetry만. 폴링을 막지 않게 따로 한 스레드에서 돌고, 앞 처리가 끝나지 않았으면 이번
    메시지는 건너뛴다(같은 경보는 10분 칸마다 알림 1건이라 다음 메시지가 다시 확인함)."""

    def __init__(self, publisher, handle: Callable[[dict], object] | None = None) -> None:
        self.publisher, self._handle = publisher, handle
        self._busy = threading.Lock()

    def publish(self, telemetry: dict) -> None:
        self.publisher.publish(telemetry)
        alarmed = any(telemetry.get("alarms", {}).values())
        if not (alarmed or telemetry.get("status") == "out_of_range"):
            return
        if not self._busy.acquire(blocking=False):
            return
        threading.Thread(target=self._run, args=(telemetry,), daemon=True).start()

    def _run(self, telemetry: dict) -> None:
        try:
            if self._handle is None:
                from autobridge_ai.pipeline import alert

                self._handle = alert.handler
            self._handle(telemetry)
        except Exception as exc:  # AgentRetryError(앞 요청 진행 중) 포함 — 다음 메시지에 다시
            log.info("%s 로컬 경보 처리: %s", telemetry.get("deviceId"), exc)
        finally:
            self._busy.release()


class MqttTelemetry:
    """IoT 발행 — autobridge/{site}/{deviceId}/telemetry, QoS 0."""

    def __init__(self, connection, site: str) -> None:
        self.conn, self.site = connection, site

    def publish(self, telemetry: dict) -> None:
        from awscrt import mqtt

        topic = TOPIC.format(site=self.site, device_id=telemetry["deviceId"])
        self.conn.publish(topic, json.dumps(telemetry), mqtt.QoS.AT_MOST_ONCE)
