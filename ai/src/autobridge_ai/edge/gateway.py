"""게이트웨이 루프 — config Shadow → S3 프로파일 → Modbus 폴링 → Telemetry, command Shadow 실행 (docs/ai/features/edge-meter.md).

command Shadow의 승인된 명령은 허용 목록(control.allowed)에 있을 때만 5번 명령으로 쓰고 다시 읽어 reported로
알린다. 같은 명령이 두 번 실행되지 않게 쓰기 전에 실행 기록(CommandJournal)에 남기고, 승인된 지 오래된 명령은
쓰지 않는다(게이트웨이가 꺼져 있던 사이 승인된 명령이 늦게 실행되지 않게).
"""

from __future__ import annotations

import json
import logging
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from boto3.dynamodb.conditions import Key
from botocore.exceptions import BotoCoreError, ClientError
from pydantic import BaseModel, ConfigDict, ValidationError
from pydantic.alias_generators import to_camel
from pymodbus.client import ModbusTcpClient
from pymodbus.exceptions import ModbusException

from autobridge_ai.contracts.message_models import (
    CommandDesired,
    CommandReported,
    ProfileDoc,
    Telemetry,
)
from autobridge_ai.control import FIELDS, allowed
from autobridge_ai.edge.publish import DynamoTelemetry, LocalAlert, MqttTelemetry
from autobridge_ai.edge.shadows import FileShadows, IotShadows, Shadows, connect_mqtt, thing
from autobridge_ai.settings import Settings
from autobridge_ai.store import client, resource
from autobridge_ai.store.codec import iso_s
from autobridge_ai.twin.adapter import PointRead, ReadError, read_points
from autobridge_ai.twin.meter_model import ADDR_MODEL, ADDR_STATUS, ALARM_BITS
from autobridge_ai.twin.run_twin_test import modbus_reader

log = logging.getLogger(__name__)

DEVICE_SCAN_S = 30.0  # autobridge_devices(bySite)를 다시 읽는 주기
TIMEOUT_S = 1.0
MODEL_EX, MODEL_BASIC = "EX", "basic"  # 41001번(3번 명령 1000) bit0 = EX 모델 (GIMAC · 가상 미터)
READBACK_POINT = "max_demand_w"  # 쓰고 다시 읽는 포인트 → readback.maxDemandW (W)
# 다시 읽은 값(포인트 화면 단위) → W. 사전의 max_demand_w는 kW(매뉴얼 W × 0.001)라 1000을 곱해 W로 되돌림
TO_WATTS = {"W": 1.0, "kW": 1e3, "MW": 1e6}
NO_READBACK = -1  # 다시 읽지 못함 (계약이 null을 받지 않음)
RESEND_S = 2.0  # command 결과를 Shadow가 확인할 때까지 다시 보내는 간격
# desired를 쓴 지 이보다 오래된 명령은 쓰지 않음 — backend가 30초 안에 결과가 없으면 실패로 닫으므로 그 뒤
# 실행은 사람이 모르는 쓰기가 된다
COMMAND_TTL_S = 30.0
JOURNAL_SIZE = 200


class _Camel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class ShadowConnection(_Camel):
    """config Shadow의 현장 접속 정보 (계약 Connection과 같은 칸)."""

    # IoT Device Shadow는 null 칸을 지우므로 desired에 칸이 빠져 온다 — 없는 칸은 null
    transport: Literal["modbus_tcp", "modbus_rtu", "bacnet_ip"]
    host: str | None = None
    port: int | None = None
    slave_id: int | None = None
    baud: int | None = None
    parity: Literal["none", "even", "odd"] | None = None
    device_instance: int | None = None
    poll_ms: int


class ShadowConfigDesired(_Camel):
    """config Shadow desired (backend → 게이트웨이). 계약 스키마에 아직 없어 여기서 정의한다."""

    profile_id: str
    profile_version: int
    s3_key: str
    connection: ShadowConnection


class CommandJournal:
    """쓰기를 시작한 명령의 requestId — 쓰기 전에 남겨, 결과를 Shadow에 알리기 전에 프로세스가 다시 떠도 같은
    명령을 다시 쓰지 않는다. path가 있으면 파일에도 남긴다(컨테이너 안 재시작)."""

    def __init__(self, path: str | Path | None = None, size: int = JOURNAL_SIZE) -> None:
        self.path = Path(path) if path else None
        self._ids: deque[str] = deque(maxlen=size)
        self._lock = threading.Lock()
        if self.path and self.path.is_file():
            try:
                self._ids.extend(json.loads(self.path.read_text(encoding="utf-8")))
            except (OSError, ValueError) as exc:
                log.warning("명령 실행 기록을 읽지 못함: %s", exc)

    def __contains__(self, request_id: str) -> bool:
        with self._lock:
            return request_id in self._ids

    def add(self, request_id: str) -> None:
        with self._lock:
            self._ids.append(request_id)
            ids = list(self._ids)
        if self.path:
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(ids), encoding="utf-8")
            tmp.replace(self.path)


@dataclass
class Device:
    """적용 중인 설비 하나 (config Shadow desired · 프로파일 · Modbus 연결)."""

    device_id: str
    config: dict
    profile: dict
    client: ModbusTcpClient
    model: str | None = None  # 접속 뒤 확인한 장비 모델 (EX · basic, 모르면 None)
    next_poll: float = 0.0
    last_request: str | None = None  # 이미 처리한 command requestId
    pending: dict | None = None  # 실행했지만 Shadow reported에서 아직 확인하지 못한 결과
    resend_at: float = 0.0

    def read(self, fc: int, address: int, count: int) -> list[int]:
        return modbus_reader(self.client, self.config["connection"]["slaveId"])(fc, address, count)


def build_telemetry(
    device_id: str,
    profile: dict,
    reads: dict[str, PointRead],
    status_word: int | None,
    now: datetime,
) -> dict | None:
    """읽은 값 → Telemetry. 모두 읽지 못했거나(offline) 30527번 경보 칸을 읽지 못하면 None —
    보내지 않는다 (계약 alarms에 '모름'이 없어 정상 경보로 꾸며 보내지 않음)."""
    if not reads or all(r.error for r in reads.values()) or status_word is None:
        return None
    ranges = {p["pointId"]: p["range"] for p in profile["points"]}
    status, values = "ok", {}
    for field, point_id in FIELDS.items():
        got = reads.get(point_id)
        if got is None or got.value is None:  # 프로파일에 없거나 못 읽음 — 0으로 채우고 표시
            values[field], status = 0.0, "out_of_range"
            continue
        values[field] = float(got.value)
        span = ranges.get(point_id) or []  # 범위가 빈 배열이면 검사하지 않음
        if span and not span[0] <= got.raw <= span[-1]:
            status = "out_of_range"
    return Telemetry.model_validate(
        {
            "deviceId": device_id,
            "ts": iso_s(now),
            "tsMs": int(now.timestamp() * 1000),
            **values,
            "alarms": {k: bool(status_word >> bit & 1) for k, bit in ALARM_BITS.items()},
            "status": status,
            "profileVersion": profile["version"],
        }
    ).model_dump(by_alias=True, mode="json")


def split_blocks(blocks: list[list[int]], keep: list[dict], dropped: list[dict]) -> list[list[int]]:
    """묶음을 fc마다, 빠진(미지원) 포인트 칸을 건너뛰어 나눔 → [시작, 칸 수, fc].

    나뉜 조각은 그 안에 온전히 든 남은 포인트의 범위로 줄인다. 경계에 걸친 포인트는 따로 읽힌다."""

    def span(p: dict) -> tuple[int, int]:
        return p["source"]["address"], p["source"]["address"] + p["source"]["count"]

    out: list[list[int]] = []
    for start, count, *_ in blocks:
        end = start + count
        here = [p for p in keep if start <= p["source"]["address"] < end]
        for fc in sorted({p["source"]["fc"] for p in here}):
            cuts = sorted(span(p) for p in dropped if p["source"]["fc"] == fc)
            edges, lo = [], start
            for a, b in cuts:
                if a < end and b > lo:
                    edges.append((lo, a))
                    lo = max(lo, b)
            edges.append((lo, end))
            for seg_lo, seg_hi in edges:
                inside = [
                    span(p)
                    for p in here
                    if p["source"]["fc"] == fc and seg_lo <= span(p)[0] and span(p)[1] <= seg_hi
                ]
                if inside:
                    first, last = min(a for a, _ in inside), max(b for _, b in inside)
                    out.append([first, last - first, fc])
    return out


class Gateway:
    """설비마다 config Shadow를 따라 프로파일을 적용하고 pollMs마다 읽어 보낸다."""

    def __init__(
        self,
        settings: Settings,
        shadows: Shadows,
        publisher,
        s3,
        device_ids: Callable[[], set[str]],
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
        journal: CommandJournal | None = None,
    ) -> None:
        self.settings, self.shadows, self.publisher, self.s3 = settings, shadows, publisher, s3
        self.device_ids, self.clock = device_ids, clock
        self.journal = journal or CommandJournal()
        self.devices: dict[str, Device] = {}

    def sync_config(self, device_id: str) -> Device | None:
        """config desired(profileId · profileVersion · s3Key · connection)가 바뀌었으면 다시 적용."""
        name = thing(device_id)
        self.shadows.watch(name, "config")
        desired, current = self.shadows.desired(name, "config"), self.devices.get(device_id)
        if not desired:
            return current
        try:
            desired = ShadowConfigDesired.model_validate(desired).model_dump(by_alias=True)
        except ValidationError as exc:
            log.warning("%s config 형식 오류: %s", device_id, exc)
            return current
        conn = desired["connection"]
        if conn["transport"] != "modbus_tcp" or conn["host"] is None or conn["port"] is None:
            log.warning("%s 지원하지 않는 접속 %s — 적용하지 않음", device_id, conn["transport"])
            return current  # 기존 연결 · reported는 그대로
        if current and current.config == desired:
            return current
        try:
            body = self.s3.get_object(Bucket=self.settings.bucket, Key=desired["s3Key"])["Body"]
            profile = ProfileDoc.model_validate_json(body.read()).model_dump(
                by_alias=True, mode="json"
            )
        except (ClientError, BotoCoreError, ValidationError) as exc:
            log.warning("%s 프로파일을 읽지 못함: %s", device_id, exc)
            return current
        if current:
            current.client.close()
        client = ModbusTcpClient(conn["host"], port=conn["port"], timeout=TIMEOUT_S, retries=0)
        device = self.devices[device_id] = Device(device_id, desired, profile, client)
        self.shadows.report(name, "config", desired)  # 적용한 값을 그대로 reported로
        log.info("%s 프로파일 %s v%s 적용", device_id, profile["profileId"], profile["version"])
        return device

    def supported(self, device: Device) -> dict:
        """폴링할 포인트만 남긴 프로파일 — 쓰기 포인트(access=write)는 읽지 않고,
        requires.model이 장비 모델과 맞는 포인트만 읽음. 모델은 처음 읽을 때 확인."""
        points = [p for p in device.profile["points"] if p["access"] != "write"]
        if device.model is None and any(p.get("requires") for p in points):
            try:
                device.model = MODEL_EX if device.read(3, ADDR_MODEL, 1)[0] & 1 else MODEL_BASIC
            except ReadError:
                log.warning(
                    "%s 장비 모델을 확인하지 못함 — 지원 조건이 있는 포인트는 건너뜀",
                    device.device_id,
                )
        keep = [
            p for p in points if not p.get("requires") or p["requires"]["model"] == device.model
        ]
        dropped = [p for p in points if p not in keep]
        if not dropped:
            return {**device.profile, "points": keep}
        blocks = split_blocks(device.profile["readBlocks"], keep, dropped)
        return {**device.profile, "readBlocks": blocks, "points": keep}

    def poll(self, device: Device) -> dict | None:
        """read_blocks대로 읽고 transform → Telemetry 발행 (쓰기 포인트 제외)."""
        reads = read_points(device.read, self.supported(device))
        try:
            status_word = device.read(4, ADDR_STATUS, 1)[0]  # 30527 경보 비트
        except ReadError:
            status_word = None
        telemetry = build_telemetry(
            device.device_id, device.profile, reads, status_word, self.clock()
        )
        if telemetry:
            self.publisher.publish(telemetry)
        return telemetry

    def _refuse(self, device: Device, request_id: str, command: dict) -> str | None:
        """쓰면 안 되는 이유 (없으면 None) — 허용 목록 밖 · 이미 쓰기를 시작한 명령 · 오래된 명령."""
        if not allowed(device.profile, command):
            return "허용 목록 밖 명령"
        if request_id in self.journal:
            return "이미 쓰기를 시작한 명령 (결과를 알리기 전에 다시 시작됨)"
        written_at = self.shadows.desired_at(thing(device.device_id), "command")
        if written_at is not None and time.time() - written_at > COMMAND_TTL_S:
            return f"승인된 지 {COMMAND_TTL_S:.0f}초가 지난 명령"
        return None

    def run_command(self, device: Device) -> dict | None:
        """command desired → 허용 · 실행 기록 · 만료 검사 → 쓰기(5번) → 다시 읽기 → reported. 같은 requestId는 한 번만."""
        name = thing(device.device_id)
        self.shadows.watch(name, "command")
        doc = self.shadows.get(name, "command")
        desired, reported = doc["desired"], doc["reported"] or {}
        if device.pending:  # 실행과 전달을 나눔 — 확인될 때까지 같은 결과만 다시 보냄
            if reported.get("requestId") != device.pending["requestId"]:
                if time.monotonic() >= device.resend_at:
                    self.deliver(device)
                return None
            device.pending = None  # Shadow reported에서 확인됨
        if not desired or desired.get("requestId") in (
            device.last_request,
            reported.get("requestId"),
        ):
            return None
        try:
            command = CommandDesired.model_validate(desired).command.model_dump(by_alias=True)
        except ValidationError as exc:
            log.warning("%s command 형식 오류: %s", device.device_id, exc)
            device.last_request = desired.get("requestId")
            return None
        request_id = desired["requestId"]
        result = "failed"
        if reason := self._refuse(device, request_id, command):
            log.warning("%s 명령 %s 쓰지 않음: %s", device.device_id, request_id, reason)
        else:
            self.journal.add(request_id)
            unit = device.config["connection"]["slaveId"]
            try:
                response = device.client.write_coil(command["address"], True, device_id=unit)
                result = "failed" if response.isError() else "written"
            except ModbusException as exc:  # 연결 실패 등 — 결과는 failed로 알림
                log.warning("%s 쓰기 실패: %s", device.device_id, exc)
        usable = self.supported(device)["points"]  # 폴링과 같은 지원 조건 (requires · 쓰기 제외)
        points = [p for p in usable if p["pointId"] == READBACK_POINT]
        got = read_points(device.read, {"readBlocks": [], "points": points}).get(READBACK_POINT)
        readback = NO_READBACK
        if got and got.value is not None and (scale := TO_WATTS.get(points[0]["unit"])):
            readback = round(got.value * scale)
        if readback == NO_READBACK:  # 다시 읽지 못하면 쓰기 성공으로 알리지 않음
            result = "failed"
        out = CommandReported.model_validate(
            {
                "requestId": request_id,
                "result": result,
                "readback": {"maxDemandW": readback},
                "at": iso_s(self.clock()),
            }
        ).model_dump(by_alias=True, mode="json")
        device.last_request, device.pending = request_id, out
        self.deliver(device)
        return out

    def deliver(self, device: Device) -> None:
        """보관한 command 결과를 reported로 보냄 (실패해도 RESEND_S 뒤 다시)."""
        if device.pending is None:
            return
        device.resend_at = time.monotonic() + RESEND_S
        self.shadows.report(thing(device.device_id), "command", device.pending)

    def step(self, device_id: str) -> None:
        device = self.sync_config(device_id)
        if device:  # 명령을 폴링보다 먼저 — 응답 없는 설비 읽기가 명령을 늦추지 않게
            self.run_command(device)
        if device and time.monotonic() >= device.next_poll:
            device.next_poll = time.monotonic() + device.config["connection"]["pollMs"] / 1000
            self.poll(device)

    def run(self, stop: threading.Event) -> None:
        ids: set[str] = set()
        scanned = 0.0
        while not stop.is_set():
            if time.monotonic() - scanned >= DEVICE_SCAN_S:
                ids, scanned = self.device_ids(), time.monotonic()
            for device_id in sorted(ids):
                try:
                    self.step(device_id)
                except Exception:  # 한 설비의 오류가 다른 설비를 멈추지 않게
                    log.exception("%s 처리 실패", device_id)
            stop.wait(0.1)


def site_devices(table, shadows: Shadows, site: str) -> Callable[[], set[str]]:
    """autobridge_devices(bySite) + 로컬 Shadow에 config가 들어온 설비."""

    def scan() -> set[str]:
        ids = {t.removeprefix("autobridge-") for t in shadows.things()}
        try:
            query = {"IndexName": "bySite", "KeyConditionExpression": Key("site").eq(site)}
            while True:  # 결과가 페이지로 나뉘면 끝까지 이어 읽음
                page = table.query(**query)
                ids |= {item["deviceId"] for item in page["Items"]}
                if "LastEvaluatedKey" not in page:
                    break
                query["ExclusiveStartKey"] = page["LastEvaluatedKey"]
        except (ClientError, BotoCoreError) as exc:
            log.warning("설비 목록을 읽지 못함: %s", exc)
        return ids

    return scan


def build_gateway(settings: Settings) -> Gateway:
    dynamodb = resource("dynamodb", settings)
    s3 = client("s3", settings)
    if settings.iot_mode == "aws":
        holder: list[IotShadows] = []  # 다시 연결 콜백은 연결을 만든 뒤 생기는 사본을 가리킴
        conn = connect_mqtt(settings, on_resumed=lambda: holder[0].resume())
        shadows, publisher = IotShadows(conn), MqttTelemetry(conn, settings.site)
        holder.append(shadows)
    else:
        path = settings.local_shadow_file
        shadows = FileShadows(path) if path else Shadows()
        publisher = LocalAlert(DynamoTelemetry(dynamodb.Table(settings.table("telemetry"))))
    devices = site_devices(dynamodb.Table(settings.table("devices")), shadows, settings.site)
    # 로컬 Shadow 파일을 두는 곳(볼륨)에 실행 기록도 둔다 — 컨테이너를 다시 띄워도 남게. AWS는 새 작업이 뜨는
    # 시간이 COMMAND_TTL_S보다 길어 만료 검사가 같은 역할을 한다
    shadow_file = settings.local_shadow_file
    journal = CommandJournal(Path(shadow_file).with_name("commands.json") if shadow_file else None)
    return Gateway(settings, shadows, publisher, s3, devices, journal=journal)
