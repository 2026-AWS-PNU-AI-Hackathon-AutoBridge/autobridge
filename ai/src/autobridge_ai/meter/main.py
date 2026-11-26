"""가상 미터 — pymodbus 서버 · twin Shadow · 장치 식별 (docs/ai/features/edge-meter.md 4절).

`python -m autobridge_ai.meter.main`은 AUTOBRIDGE_METER_PORT(기본 5020)에서 Modbus TCP로 응답한다.
값은 twin/meter_model.py가 낸다 (시험장과 같은 코드). 43번(0x2B/0x0E) 장치 식별에 답하고,
twin Shadow의 desired(전압 · 경보 · alarmBits · rampMs)를 1초마다 확인해 바뀌면 반영하고 reported로
돌려준다. 램프 중 전압은 Modbus로 읽는 순간 값이다.

따라갈 설비는 AUTOBRIDGE_METER_DEVICES(쉼표 deviceId). `*`(모든 설비)는 로컬 전용이다.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import threading
import time
import urllib.request
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from typing import Protocol
from urllib.parse import urlencode

from pymodbus import ModbusDeviceIdentification
from pymodbus.constants import ExcCodes
from pymodbus.server import ModbusTcpServer
from pymodbus.simulator import DataType, SimData, SimDevice

from autobridge_ai.logs import configure_logging
from autobridge_ai.settings import Settings, get_settings
from autobridge_ai.twin.meter_model import COMMS, IDENTITY, MeterModel

log = logging.getLogger(__name__)

_SPACE = 2000  # 칸 공간. 어느 칸이 있는지는 모델이 정합니다 (일반 가상 미터는 model.spans()로 필요한 칸만)
CLIENT_ID = "autobridge-meter"
HTTP_TIMEOUT_S = 1.0
NO_RESPONSE_S = 3.0  # comm=no_response: 게이트웨이 읽기 제한(edge TIMEOUT_S 1초)보다 늦게 답함


def identity() -> ModbusDeviceIdentification:
    """43번 장치 식별 응답 (기본 객체 0 제조사 · 1 제품 코드 · 2 판, 일반 객체 5 모델 이름)."""
    return ModbusDeviceIdentification(
        info_name={
            "VendorName": IDENTITY["vendor"],
            "ProductCode": IDENTITY["model"],
            "MajorMinorRevision": IDENTITY["version"],
            "ModelName": IDENTITY["model"],
        }
    )


class TwinShadow(Protocol):
    """twin Shadow (계약 TwinState) — 로컬은 게이트웨이 HTTP, AWS는 IoT named Shadow `twin`."""

    def desired(self) -> dict | None: ...

    def report(self, reported: dict) -> None: ...


class TwinFollower:
    """여러 설비(autobridge-*)의 twin Shadow를 따라감. 가상 미터는 하나라 가장 최근 desired를 넣고,
    desired가 있는 설비마다 같은 reported를 씁니다 (바뀐 곳만)."""

    def __init__(self) -> None:
        self._items: list[dict] = []

    def items(self) -> list[dict]:  # [{thingName, version, state: {desired, reported}}]
        raise NotImplementedError

    def send(self, thing_name: str, reported: dict) -> None:
        raise NotImplementedError

    def desired(self) -> dict | None:
        self._items = [i for i in self.items() if i["state"].get("desired")]
        latest = max(self._items, key=lambda i: i["version"], default=None)
        return latest["state"]["desired"] if latest else None

    def report(self, reported: dict) -> None:
        for item in self._items:
            if item["state"].get("reported") != reported:
                self.send(item["thingName"], reported)


class GatewayTwinShadow(TwinFollower):
    """로컬 (AUTOBRIDGE_IOT_MODE=local) — 게이트웨이 /local/shadow의 twin 문서."""

    def __init__(self, edge_url: str, token: str | None = None) -> None:
        super().__init__()
        self.url = f"{edge_url.rstrip('/')}/local/shadow"
        self.headers = {"Content-Type": "application/json"} | (
            {"X-Internal-Token": token} if token else {}
        )

    def _call(self, query: dict, body: dict | None = None) -> dict:
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(  # noqa: S310 — 설정의 게이트웨이 주소(http)만
            f"{self.url}?{urlencode(query)}", data=data, headers=self.headers
        )
        with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT_S) as response:  # noqa: S310
            return json.loads(response.read())

    def items(self) -> list[dict]:
        try:
            return self._call({"name": "twin"})["items"]
        except (OSError, ValueError, KeyError) as exc:  # 게이트웨이가 아직 없음 — 다음 주기에
            log.warning("twin Shadow를 읽지 못함: %s", exc)
            return []

    def send(self, thing_name: str, reported: dict) -> None:
        try:
            self._call({"thingName": thing_name, "name": "twin"}, {"state": {"reported": reported}})
        except (OSError, ValueError) as exc:
            log.warning("%s twin reported를 쓰지 못함: %s", thing_name, exc)


class IotTwinShadow(TwinFollower):
    """AWS — 게이트웨이와 같은 IotShadows(MQTT 구독 사본)로 twin named Shadow를 따라감."""

    def __init__(self, shadows, things: Sequence[str] | Callable[[], list[str]] = ()) -> None:
        super().__init__()
        self.shadows = shadows
        self.things = things if callable(things) else (lambda names=list(things): names)

    def items(self) -> list[dict]:
        for thing_name in self.things():  # 구독이 실패 · 끊겼으면 다시 (구독 중이면 할 일 없음)
            self.shadows.watch(thing_name, "twin")
        return self.shadows.items("twin")

    def send(self, thing_name: str, reported: dict) -> None:
        self.shadows.report(thing_name, "twin", reported)


def build_shadow(settings: Settings) -> TwinShadow:
    if settings.iot_mode == "aws":  # 미터 정책은 autobridge-* twin만 — 따라갈 설비를 설정으로 받음
        from autobridge_ai.edge.shadows import IotShadows, connect_mqtt, thing

        holder: list[IotShadows] = []  # 다시 연결(새 세션)되면 twin을 다시 구독 · get
        conn = connect_mqtt(settings, client_id=CLIENT_ID, on_resumed=lambda: holder[0].resume())
        shadows = IotShadows(conn)
        holder.append(shadows)
        devices = settings.meter_device_ids()
        if "*" in devices:  # 로컬 전용(설정 검사) — 사이트의 모든 설비를 따라감
            return IotTwinShadow(shadows, SiteThings(settings))
        if not devices:
            log.warning("AUTOBRIDGE_METER_DEVICES가 비어 있어 따라갈 twin Shadow가 없습니다")
        return IotTwinShadow(shadows, [thing(d) for d in devices])
    return GatewayTwinShadow(settings.edge_url, settings.token())


class SiteThings:
    """autobridge_devices(bySite)의 설비 → Shadow 이름. rescan_s마다 다시 읽는다 (METER_DEVICES='*', 로컬 전용)."""

    def __init__(self, settings: Settings, rescan_s: float = 30.0) -> None:
        from autobridge_ai.edge.gateway import site_devices
        from autobridge_ai.edge.shadows import Shadows
        from autobridge_ai.store import resource

        table = resource("dynamodb", settings).Table(settings.table("devices"))
        self._scan = site_devices(table, Shadows(), settings.site)
        self._rescan_s, self._at, self._names = rescan_s, float("-inf"), []

    def __call__(self) -> list[str]:
        from autobridge_ai.edge.shadows import thing

        if time.monotonic() - self._at >= self._rescan_s:
            self._at, self._names = time.monotonic(), [thing(d) for d in sorted(self._scan())]
        return list(self._names)


def apply_shadow(
    model: MeterModel, shadow: TwinShadow, now: Callable[[], datetime] = lambda: datetime.now(UTC)
) -> dict:
    """desired를 모델에 반영하고 reported를 돌려줍니다 (계약 ShadowTwinDesired · TwinState.reported).

    desired가 바뀐 때만 반영: volt는 rampMs 동안 서서히(0 · 없음이면 바로), alarmBits가 있으면 30527번 칸
    전체 값(3 · 4 · 6번 비트 = alarms), 없으면 alarms만. reported = {volt(지금 값), alarms, alarmBits(지금
    칸 값), baseVolt(원래 전압), appliedAt(반영한 시각), comm(통신 상태)} — null 칸은 Shadow가 지우므로
    넣지 않음."""
    desired = shadow.desired()
    if desired:  # 통신 상태는 desired가 같아도 늘 맞춤 (없으면 normal)
        model.comm = desired["comm"] if desired.get("comm") in COMMS else "normal"
    if desired and desired != model.applied_desired:
        model.ramp_to(float(desired["volt"]), int(desired.get("rampMs") or 0))
        if desired.get("alarmBits") is not None:
            model.set_alarm_bits(int(desired["alarmBits"]))
        else:
            model.alarms.update(
                {k: bool(v) for k, v in desired["alarms"].items() if k in model.alarms}
            )
            model.extra_bits = 0
        model.applied_desired = desired
        model.applied_at = now().astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    reported = {
        "volt": model.advance(),
        "alarms": dict(model.alarms),
        "alarmBits": model.status_word,
        "baseVolt": model.base_volt,
        "appliedAt": model.applied_at,
        "comm": model.comm,
    }
    reported = {k: v for k, v in reported.items() if v is not None}
    shadow.report(reported)
    return reported


def build_device(model: MeterModel, device_id: int = 0) -> SimDevice:
    """모델을 감싼 SimDevice. 요청마다 action이 모델에게 값을 받아 칸에 채웁니다."""

    async def action(fc, start, address, count, registers, set_values):
        if model.delay_s or model.comm == "no_response":
            await asyncio.sleep(
                max(model.delay_s, NO_RESPONSE_S if model.comm == "no_response" else 0)
            )
        if fc == 5:
            result = model.write_coil(address, bool(set_values and set_values[0]))
            return ExcCodes(result) if result else None
        words = model.read(fc, address, count)
        if isinstance(words, int):
            return ExcCodes(words)
        registers[address - start : address - start + count] = words
        return None

    spans_of = getattr(model, "spans", None)  # 일반 가상 미터만 칸 배치가 따로 있음
    spans = spans_of() if spans_of else [(0, _SPACE)]

    def regs() -> list[SimData]:
        return [SimData(a, count=n, values=0, datatype=DataType.REGISTERS) for a, n in spans]

    bits = [SimData(0, count=_SPACE, values=False, datatype=DataType.BITS)]
    return SimDevice(id=device_id, simdata=(bits, list(bits), regs(), regs()), action=action)


class MeterServer:
    """별도 스레드의 이벤트 루프에서 도는 가상 미터 (시험장 · 시험용)."""

    def __init__(self, model: MeterModel, host: str = "127.0.0.1", port: int = 5020) -> None:
        self.model, self.host, self.port = model, host, port
        self._loop = asyncio.new_event_loop()
        self._server: ModbusTcpServer | None = None
        self._thread = threading.Thread(target=self._loop.run_forever, daemon=True)

    def start(self) -> MeterServer:
        async def listen() -> None:  # 서버는 자기 이벤트 루프 안에서 만들어야 합니다
            self._server = ModbusTcpServer(
                build_device(self.model), address=(self.host, self.port), identity=identity()
            )
            await self._server.serve_forever(background=True)

        if self._thread.is_alive():  # 이미 띄움 (start() 뒤 with로 다시 들어옴)
            return self
        self._thread.start()
        asyncio.run_coroutine_threadsafe(listen(), self._loop).result(5)
        return self

    def stop(self) -> None:
        if self._server:
            with contextlib.suppress(Exception):
                asyncio.run_coroutine_threadsafe(self._server.shutdown(), self._loop).result(5)
        self._loop.call_soon_threadsafe(self._loop.stop)
        self._thread.join(5)

    def __enter__(self) -> MeterServer:
        return self.start()

    def __exit__(self, *exc: object) -> None:
        self.stop()


async def serve(model: MeterModel, port: int, shadow: TwinShadow, period_s: float = 1.0) -> None:
    server = ModbusTcpServer(build_device(model), address=("0.0.0.0", port), identity=identity())  # noqa: S104
    await server.serve_forever(background=True)
    log.info("가상 미터 :%s", port)
    while True:
        # HTTP · MQTT가 Modbus 응답을 막지 않게 따로 스레드에서
        await asyncio.to_thread(apply_shadow, model, shadow)
        await asyncio.sleep(period_s)


def main() -> None:
    configure_logging()
    settings = get_settings()
    asyncio.run(serve(MeterModel(), settings.meter_port, build_shadow(settings)))


if __name__ == "__main__":
    main()
