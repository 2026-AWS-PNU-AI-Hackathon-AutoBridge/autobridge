"""twin Shadow 연결 — Spring이 쓴 desired가 가상 미터 값 · reported에 반영 (로컬 HTTP · IoT)."""

import json
import threading
import time
from collections.abc import Callable
from typing import Any

import pytest
import uvicorn
from tests.support import EnvSettings

from autobridge_ai.edge import gateway as edge_gw
from autobridge_ai.edge import main as edge_main
from autobridge_ai.edge import shadows as edge_sh
from autobridge_ai.meter.main import GatewayTwinShadow, IotTwinShadow, apply_shadow, build_shadow
from autobridge_ai.twin.meter_model import ADDR_STATUS, MeterModel, float_to_words

THING = "autobridge-dev_01JD3S1A2B3C4D5E6F7G8H9J0K"
OTHER = "autobridge-dev_02"
DESIRED = {"volt": 230.0, "alarms": {"pf": True, "freq": False, "thd": True}}


def seen(reported: dict) -> dict:
    """reported 중 desired와 같은 칸 (v1.6 reported에는 alarmBits · baseVolt · appliedAt도 있음)."""
    return {k: reported[k] for k in ("volt", "alarms")}


@pytest.fixture
def gateway_url(clean_env, free_port):
    clean_env.setenv("AUTOBRIDGE_INTERNAL_TOKEN", "local-dev-token")
    gateway = edge_gw.Gateway(EnvSettings(), edge_sh.Shadows(), None, None, set)
    config = uvicorn.Config(edge_main.create_app(gateway), port=free_port, log_level="warning")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.monotonic() + 5
    while not server.started and time.monotonic() < deadline:
        time.sleep(0.02)
    yield f"http://127.0.0.1:{free_port}", gateway
    server.should_exit = True
    thread.join(5)


def test_local_twin_desired_reaches_meter_and_reported(gateway_url):
    url, gateway = gateway_url
    model = MeterModel()
    shadow = GatewayTwinShadow(url, "local-dev-token")
    assert apply_shadow(model, shadow)["volt"] == 220.9  # desired 없음 — 그대로
    spring = GatewayTwinShadow(url, "local-dev-token")  # Spring이 부르는 것과 같은 HTTP
    spring._call({"thingName": THING, "name": "twin"}, {"state": {"desired": DESIRED}})
    reported = apply_shadow(model, shadow)
    assert seen(reported) == DESIRED and reported["alarmBits"] == (1 << 3) | (1 << 6)
    assert reported["baseVolt"] == 220.9 and reported["appliedAt"].endswith("Z")
    assert model.read(4, ADDR_STATUS, 1) == [(1 << 3) | (1 << 6)]
    assert gateway.shadows.get(THING, "twin") == {"desired": DESIRED, "reported": reported}
    later = {"volt": 210.0, "alarms": dict.fromkeys(("pf", "freq", "thd"), False)}
    spring._call({"thingName": OTHER, "name": "twin"}, {"state": {"desired": later}})
    assert seen(apply_shadow(model, shadow)) == later  # 가장 최근 desired
    assert seen(gateway.shadows.get(THING, "twin")["reported"]) == later  # 같은 미터라 모두에 알림


def test_local_twin_alarm_bits_ramp_and_reset(gateway_url):
    """v1.6: alarmBits(30527 칸 전체) · rampMs(서서히) · reset(Spring이 baseVolt · 비트 0을 씀)이 미터에 반영."""
    url, gateway = gateway_url
    now = [100.0]
    model = MeterModel(clock=lambda: now[0])
    shadow, spring = GatewayTwinShadow(url, "local-dev-token"), GatewayTwinShadow(url, "local-dev-token")  # fmt: skip
    bits = (1 << 3) | (1 << 0) | (1 << 15)  # 역률 + 계약 alarms 밖 비트 둘
    ramp = {"volt": 230.0, "alarms": {"pf": True, "freq": False, "thd": False}, "alarmBits": bits, "rampMs": 10_000}  # fmt: skip
    spring._call({"thingName": THING, "name": "twin"}, {"state": {"desired": ramp}})
    first = apply_shadow(model, shadow)
    assert first["volt"] == 220.9 and first["alarmBits"] == bits  # 램프 시작 — 아직 처음 전압
    assert model.read(4, ADDR_STATUS, 1) == [bits] and model.alarms["pf"]
    now[0] += 5  # 반쯤
    mid = (220.9 + 230.0) / 2
    assert model.read(4, 0, 2) == float_to_words(mid)  # 주기 반영 전에도 Modbus는 그 순간 값
    assert apply_shadow(model, shadow)["volt"] == pytest.approx(mid)
    now[0] += 6  # 끝
    assert apply_shadow(model, shadow)["volt"] == 230.0
    assert gateway.shadows.get(THING, "twin")["reported"]["volt"] == 230.0
    reset = {"volt": first["baseVolt"], "alarms": dict.fromkeys(("pf", "freq", "thd"), False), "alarmBits": 0, "rampMs": 0}  # fmt: skip
    spring._call({"thingName": THING, "name": "twin"}, {"state": {"desired": reset}})
    back = apply_shadow(model, shadow)
    assert (back["volt"], back["alarmBits"]) == (220.9, 0) and model.read(4, ADDR_STATUS, 1) == [0]


def test_gateway_unreachable_keeps_meter(clean_env, free_port):
    model = MeterModel()
    assert apply_shadow(model, GatewayTwinShadow(f"http://127.0.0.1:{free_port}"))["volt"] == 220.9


class FakeMqtt:
    def __init__(self) -> None:
        self.published: list[tuple[str, str]] = []
        self.callbacks: dict[str, Callable[..., Any]] = {}

    def subscribe(self, topic, qos, callback):
        self.callbacks[topic] = callback

        class Done:
            def result(self, timeout):
                return None

        return Done(), 1

    def publish(self, topic, payload, qos):
        self.published.append((topic, payload))


def test_iot_twin_desired_reaches_meter_and_reported(clean_env, monkeypatch):
    conn = FakeMqtt()
    hooks = []
    monkeypatch.setattr(
        edge_sh, "connect_mqtt", lambda s, client_id, on_resumed: hooks.append(on_resumed) or conn
    )
    settings = EnvSettings(iot_mode="aws", meter_devices="dev_01JD3S1A2B3C4D5E6F7G8H9J0K")
    shadow = build_shadow(settings)
    assert isinstance(shadow, IotTwinShadow)
    base = f"$aws/things/{THING}/shadow/name/twin"
    model = MeterModel()
    apply_shadow(model, shadow)  # 처음 읽을 때 구독 · get
    assert (f"{base}/get", "{}") in conn.published
    doc = {"current": {"state": {"desired": DESIRED, "reported": None}}}
    conn.callbacks[f"{base}/update/documents"](base, json.dumps(doc).encode())
    reported = apply_shadow(model, shadow)
    assert seen(reported) == DESIRED
    assert model.volt == 230.0
    assert conn.published[-1] == (f"{base}/update", json.dumps({"state": {"reported": reported}}))
    confirmed = {"current": {"state": {"desired": DESIRED, "reported": reported}}}
    conn.callbacks[f"{base}/update/documents"](base, json.dumps(confirmed).encode())
    count = len(conn.published)  # Shadow가 reported를 확인한 뒤
    apply_shadow(model, shadow)
    assert len(conn.published) == count  # 바뀐 것이 없으면 다시 쓰지 않음


def test_iot_twin_resume_after_reconnect(clean_env, monkeypatch):
    conn, hooks = FakeMqtt(), []
    monkeypatch.setattr(
        edge_sh, "connect_mqtt", lambda s, client_id, on_resumed: hooks.append(on_resumed) or conn
    )
    settings = EnvSettings(iot_mode="aws", meter_devices="dev_01JD3S1A2B3C4D5E6F7G8H9J0K")
    shadow, model = build_shadow(settings), MeterModel()
    apply_shadow(model, shadow)
    base = f"$aws/things/{THING}/shadow/name/twin"
    conn.published.clear()
    hooks[0]().join(5)  # 새 세션으로 다시 연결 → resume
    assert conn.published == [(f"{base}/get", "{}")]  # 다시 구독하고 get
    missed = {"state": {"desired": DESIRED}}  # 끊긴 동안 바뀐 desired
    conn.callbacks[f"{base}/get/accepted"](base, json.dumps(missed))
    assert seen(apply_shadow(model, shadow)) == DESIRED and model.volt == 230.0


def test_local_mode_builds_gateway_shadow(clean_env):
    assert isinstance(build_shadow(EnvSettings()), GatewayTwinShadow)
