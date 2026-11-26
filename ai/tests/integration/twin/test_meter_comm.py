"""가상 미터 통신 고장 (계약 v1.7 twin comm) — no_data는 0, no_response는 게이트웨이 제한보다 늦게 답함."""

import time

import pytest
from pymodbus.client import ModbusTcpClient
from pymodbus.exceptions import ModbusException

from autobridge_ai.meter import main as meter
from autobridge_ai.meter.main import MeterServer, apply_shadow
from autobridge_ai.twin.meter_model import ADDR_STATUS, ADDR_VOLT_AVG, MeterModel

DESIRED = {"volt": 220.9, "alarms": {"pf": True, "freq": False, "thd": False}}


def test_desired_comm_reaches_model_and_reported(shadow):
    model = MeterModel()
    shadow.state["desired"] = DESIRED | {"comm": "no_data"}
    assert apply_shadow(model, shadow)["comm"] == "no_data" == model.comm
    # 측정 칸(4번 명령)은 모두 0 — 경보 칸도 0
    assert model.read(4, ADDR_VOLT_AVG, 2) == [0, 0]
    assert model.read(4, ADDR_STATUS, 1) == [0]
    # 범위 밖 읽기는 여전히 오류 응답
    assert isinstance(model.read(4, 600, 2), int)
    # comm이 빠진 desired(v1.7 전) = normal
    shadow.state["desired"] = DESIRED
    assert apply_shadow(model, shadow)["comm"] == "normal"
    assert model.read(4, ADDR_VOLT_AVG, 2) != [0, 0]
    # 모르는 값은 normal로
    shadow.state["desired"] = DESIRED | {"comm": "broken"}
    assert apply_shadow(model, shadow)["comm"] == "normal"


def test_twin_test_model_defaults_to_normal():
    """시험장(run_twin_test)이 만드는 모델은 늘 정상 통신."""
    assert MeterModel().comm == "normal"


def test_no_response_answers_later_than_the_gateway_waits(free_port, monkeypatch):
    monkeypatch.setattr(meter, "NO_RESPONSE_S", 1.5)
    model = MeterModel(comm="no_response")
    with MeterServer(model, port=free_port):
        client = ModbusTcpClient("127.0.0.1", port=free_port, timeout=0.5, retries=0)
        assert client.connect()
        started = time.monotonic()
        with pytest.raises(ModbusException):
            client.read_input_registers(ADDR_VOLT_AVG, count=2, device_id=1)
        assert time.monotonic() - started < 1.5
        client.close()
        model.comm = "normal"
        again = ModbusTcpClient("127.0.0.1", port=free_port, timeout=2, retries=0)
        assert again.connect()
        time.sleep(1.2)  # 앞서 늦게 보낸 답이 끝나길 기다림
        assert not again.read_input_registers(ADDR_VOLT_AVG, count=2, device_id=1).isError()
        again.close()
