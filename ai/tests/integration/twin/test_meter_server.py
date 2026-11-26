"""가상 미터 — 동작 모델 · pymodbus 서버(실제 소켓) · 시나리오 6종."""

import struct

import pytest
from pymodbus.client import ModbusTcpClient

from autobridge_ai.meter.main import MeterServer
from autobridge_ai.twin.meter_model import (
    ADDR_ENERGY_IMPORT,
    ADDR_GIGA,
    MeterModel,
    float_to_words,
)
from autobridge_ai.twin.scenarios import ROUNDS, SCENARIOS, daily_curr


def words_to_float(words: list[int]) -> float:
    return struct.unpack(">f", struct.pack(">HH", *words))[0]


def test_float_words_match_manual_example():
    assert float_to_words(220.9) == [0x435C, 0xE666]
    assert float_to_words(220.9, "CDAB") == [0xE666, 0x435C]
    assert words_to_float([0x42DC, 0x0000]) == 110.0  # 매뉴얼 예제 42 DC 00 00


def test_model_limits_and_ex_only():
    model = MeterModel()
    assert model.read(4, 0, 124) != 3
    assert model.read(4, 0, 125) == 3  # 124칸 상한
    assert model.read(4, 540, 4) == 2  # 표 밖
    assert model.read(1, 0, 1) == 1  # 쓰기 전용 코일
    assert model.read(3, 1000, 1) == [1]  # 41001 EX 모델
    assert model.write_coil(5, True) == 2
    basic = MeterModel(ex_model=False)
    assert basic.read(4, 0, 44) != 2
    assert basic.read(4, 40, 10) == 2  # EX 전용 칸이 섞인 묶음은 통째로 거절


def test_giga_rollover_on_read():
    model = MeterModel(giga=2, energy_wh=999_999_000.0, energy_tick_wh=3_000.0)
    model.read(4, ADDR_ENERGY_IMPORT, 2)
    assert (model.giga, model.energy_wh) == (3, 2_000.0)
    assert model.truth()["energy_active_import"] == pytest.approx(3_000_002.0)


def test_scenarios_six():
    assert len(SCENARIOS) == 6
    for scenario in SCENARIOS:
        model = scenario.build()
        for rnd in range(ROUNDS):
            scenario.prepare(model, rnd)
            assert all(v >= 0 for v in model.truth().values())
    assert daily_curr(13) > daily_curr(3) == daily_curr(21)  # 낮에 높고 밤에 낮음


def test_server_over_socket(free_port):
    model = MeterModel(giga=1)
    with MeterServer(model, port=free_port):
        client = ModbusTcpClient("127.0.0.1", port=free_port, timeout=1, retries=0)
        assert client.connect()
        block = client.read_input_registers(0, count=44, device_id=1)
        assert words_to_float(list(block.registers[0:2])) == pytest.approx(220.9, rel=1e-6)
        assert client.read_input_registers(ADDR_GIGA, count=1, device_id=1).registers == [1]
        assert client.read_input_registers(600, count=2, device_id=1).exception_code == 2
        assert client.read_input_registers(0, count=125, device_id=1).exception_code == 3
        assert client.read_coils(0, count=1, device_id=1).exception_code == 1
        assert not client.write_coil(0, True, device_id=1).isError()
        client.close()
    assert model.writes == ["WH_RESET"]
    assert model.truth()["energy_active_import"] == 0.0
