"""twin Shadow (로컬 가짜) · 43번 장치 식별."""

from datetime import UTC, datetime

from pymodbus.client import ModbusTcpClient
from pymodbus.pdu.mei_message import ReadDeviceInformationResponse

from autobridge_ai.meter.main import MeterServer, apply_shadow
from autobridge_ai.twin.meter_model import ADDR_STATUS, MeterModel


def test_shadow_desired_reaches_model_and_reported(shadow):
    model = MeterModel()
    # desired 전: appliedAt 없음 (null 칸은 넣지 않음), 기준 전압 · 칸 값은 있음 (v1.6)
    assert apply_shadow(model, shadow) == {
        "volt": 220.9,
        "alarms": dict.fromkeys(("pf", "freq", "thd"), False),
        "alarmBits": 0,
        "baseVolt": 220.9,
        "comm": "normal",
    }
    shadow.state["desired"] = {"volt": 230.0, "alarms": {"pf": True, "freq": False, "thd": True}}
    reported = apply_shadow(model, shadow, now=lambda: datetime(2026, 11, 21, 5, 10, 3, tzinfo=UTC))
    assert (
        shadow.state["reported"]
        == reported
        == {
            "volt": 230.0,
            "alarms": {"pf": True, "freq": False, "thd": True},
            "alarmBits": (1 << 3) | (1 << 6),
            "baseVolt": 220.9,
            "appliedAt": "2026-11-21T05:10:03Z",
            "comm": "normal",
        }
    )
    assert model.truth()["volt_avg"] == 230.0
    assert model.read(4, ADDR_STATUS, 1) == [(1 << 3) | (1 << 6)]  # 30527 3번 · 6번 비트


def test_device_identification_43(free_port):
    with MeterServer(MeterModel(), port=free_port):
        client = ModbusTcpClient("127.0.0.1", port=free_port, timeout=1, retries=0)
        assert client.connect()
        response = client.read_device_information(read_code=1, object_id=0, device_id=1)
        client.close()
    assert not response.isError()
    assert isinstance(response, ReadDeviceInformationResponse)
    info = {k: v.decode() for k, v in response.information.items()}
    assert info == {0: "LS ELECTRIC", 1: "GIMAC1000", 2: "virtual-1.0"}
