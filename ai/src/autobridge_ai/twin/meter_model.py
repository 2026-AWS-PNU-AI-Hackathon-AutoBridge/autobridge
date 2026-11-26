"""가상 미터 동작 모델 — GIMAC1000 레지스터 배치를 흉내 내고 참값을 함께 냅니다.

시험장(run_twin_test)과 현장 가상 미터(meter/main.py)가 같은 코드를 씁니다.
Modbus 서버와는 떨어져 있어(pymodbus를 모름) 순수 계산만 합니다. 배치 · 가정은 docs/ai/features/twin-test.md 3절.
"""

from __future__ import annotations

import struct
import time
from collections.abc import Callable
from dataclasses import dataclass, field

EXC_ILLEGAL_FUNCTION, EXC_ILLEGAL_ADDRESS, EXC_ILLEGAL_VALUE = 1, 2, 3  # Modbus 예외 코드

MAX_READ = 124  # 한 번에 읽을 수 있는 연속 칸 (16쪽 중요사항)
GIGA_WH = 1e9  # Giga 카운터 1 = 10⁹ Wh (가정 — 매뉴얼은 '합산 필요'만 적음)

# 입력 칸(FC 4, 30000번대, SWAP 적용). 주소 = 번호 - 30001
INPUT_END = 542  # 측정값 0~541
ADDR_VOLT_AVG = 0  # 30001 평균 전압 (F004)
ADDR_CURR_AVG = 2  # 30003 평균 전류
ADDR_PF = 22  # 30023 역률 (F004)
ADDR_POWER_TOTAL = 24  # 30025 순시 유효전력 W
ADDR_FREQ = 30  # 30031 주파수 Hz (F004)
ADDR_ENERGY_IMPORT = 32  # 30033 순방향유효전력량 Wh (F004)
ADDR_STATUS = 526  # 30527 상태 · 경보 비트 (uint16)
ADDR_GIGA = 530  # 30531 Giga 카운터 (uint16)
# 30147 MAX 디멘드 유효전력 W (매뉴얼 2쪽, EX 전용) — 1101번 MAX DEMAND W RESET 뒤 다시 읽는 칸
ADDR_MAX_DEMAND = 146
EX_ONLY = range(44, 520)  # EX 모델 전용 칸 (가정: 기본 모델 묶음 [0,44] · [520,16] 밖)
ALARM_BITS = {"pf": 3, "freq": 4, "thd": 6}
ALARM_MASK = sum(1 << bit for bit in ALARM_BITS.values())
# 통신 상태 (계약 twin comm): 정상 · 답하지 않음(meter/main이 늦게 답함) · 측정 칸을 모두 0으로
COMMS = ("normal", "no_response", "no_data")

# 보관 칸(FC 3, 40000번대, SWAP 적용 안 함)
ADDR_MODEL = 1000  # 41001 모델 (bit0 = EX)
ADDR_SWAP_RS485 = 1008  # 41009
ADDR_SWAP_ETH = 1021  # 41022

# 쓰기 전용 코일(FC 5). 읽기(FC 1)는 거절
WRITE_COILS = {0: "WH_RESET", 1100: "MAX_DEMAND_W_RESET"}

IDENTITY = {"vendor": "LS ELECTRIC", "model": "GIMAC1000", "version": "virtual-1.0"}


def float_to_words(value: float, word_order: str = "ABCD") -> list[int]:
    hi, lo = struct.unpack(">HH", struct.pack(">f", value))
    return [lo, hi] if word_order == "CDAB" else [hi, lo]


@dataclass
class MeterModel:
    """미터 한 대의 상태. 3상 4선: 전력 = 3 × 상전압 × 전류 × 역률."""

    volt: float = 220.9
    curr: float = 120.0
    pf: float = 0.95
    freq: float = 60.0
    energy_wh: float = 1_285_000.0  # 30033 칸 값 (10⁹ 아래)
    giga: int = 0
    ex_model: bool = True
    word_order: str = "ABCD"
    alarms: dict[str, bool] = field(default_factory=lambda: dict.fromkeys(ALARM_BITS, False))
    max_demand_w: float = 82_000.0
    energy_tick_wh: float = 0.0  # 전력량 칸을 읽을 때마다 늘어나는 양 (오래된 미터 시나리오)
    delay_s: float = 0.0  # 응답 지연 (통신 지연 시나리오)
    comm: str = "normal"  # 통신 상태 (COMMS, twin desired.comm)
    writes: list[str] = field(default_factory=list)
    # 30527번 칸의 다른 비트(3 · 4 · 6 밖) — twin alarmBits로 켬
    extra_bits: int = 0
    # 처음 전압 = 원래(기준) 전압. twin reset이 이 값으로 되돌림 (reported.baseVolt)
    base_volt: float | None = None
    clock: Callable[[], float] = time.monotonic  # 램프 시각 (시험은 가짜 시계)
    _ramp: tuple[float, float, float, float] | None = (
        None  # (시작 시각, 시작 전압, 목표 전압, 걸리는 초)
    )
    applied_desired: dict | None = (
        None  # 마지막으로 반영한 twin desired (같은 desired는 다시 반영하지 않음)
    )
    applied_at: str | None = None  # 그 시각 (ISO UTC, reported.appliedAt)

    def __post_init__(self) -> None:
        if self.base_volt is None:
            self.base_volt = self.volt

    # ── twin (가상 미터 조작) ──────────────────────────────────────
    @property
    def status_word(self) -> int:
        """30527번 칸 값 — alarms(3 · 4 · 6번 비트) + 그 밖 비트."""
        known = sum(1 << bit for k, bit in ALARM_BITS.items() if self.alarms[k])
        return known | (self.extra_bits & ~ALARM_MASK & 0xFFFF)

    def set_alarm_bits(self, bits: int) -> None:
        """칸 전체 값 → alarms(3 · 4 · 6번 비트)와 그 밖 비트로 나눠 둠."""
        self.alarms.update({k: bool(bits >> bit & 1) for k, bit in ALARM_BITS.items()})
        self.extra_bits = bits & ~ALARM_MASK & 0xFFFF

    def ramp_to(self, target: float, ramp_ms: int = 0) -> None:
        """지금 전압에서 target까지 ramp_ms 동안 곧게 바꿈 (0이면 바로). 읽을 때마다 그 순간 값."""
        self.advance()
        if ramp_ms <= 0 or target == self.volt:
            self.volt, self._ramp = target, None
        else:
            self._ramp = (self.clock(), self.volt, target, ramp_ms / 1000)

    def advance(self) -> float:
        """램프 중이면 지금 시각의 전압으로 맞추고 돌려줌."""
        if self._ramp is not None:
            start, begin, end, span = self._ramp
            done = min(max((self.clock() - start) / span, 0.0), 1.0)
            self.volt = begin + (end - begin) * done
            if done >= 1.0:
                self.volt, self._ramp = end, None
        return self.volt

    @property
    def power_w(self) -> float:
        return 3 * self.volt * self.curr * self.pf

    def truth(self) -> dict[str, float]:
        """참값 (표준 이름 → 화면 단위). Agent에게는 주지 않습니다."""
        return {
            "volt_avg": self.volt,
            "curr_avg": self.curr,
            "power_active_total": self.power_w / 1000,
            "energy_active_import": (self.energy_wh + self.giga * GIGA_WH) / 1000,
        }

    def _tick_energy(self) -> None:
        self.energy_wh += self.energy_tick_wh
        while self.energy_wh >= GIGA_WH:
            self.energy_wh -= GIGA_WH
            self.giga += 1

    def _input_words(self) -> dict[int, int]:
        self.advance()
        words: dict[int, int] = {}
        for addr, value in (
            (ADDR_VOLT_AVG, self.volt),
            (ADDR_CURR_AVG, self.curr),
            (ADDR_PF, self.pf),
            (ADDR_POWER_TOTAL, self.power_w),
            (ADDR_FREQ, self.freq),
            (ADDR_MAX_DEMAND, self.max_demand_w),
            (ADDR_ENERGY_IMPORT, self.energy_wh),
        ):
            words[addr], words[addr + 1] = float_to_words(value, self.word_order)
        words[ADDR_STATUS] = self.status_word
        words[ADDR_GIGA] = self.giga & 0xFFFF
        return words

    def read(self, fc: int, address: int, count: int) -> list[int] | int:
        """레지스터 읽기 → 값 목록 또는 Modbus 예외 코드."""
        if fc == 1:
            return EXC_ILLEGAL_FUNCTION  # 코일은 쓰기 전용
        if not 1 <= count <= MAX_READ:
            return EXC_ILLEGAL_VALUE
        span = range(address, address + count)
        if fc == 4:
            if span.stop > INPUT_END:
                return EXC_ILLEGAL_ADDRESS
            if not self.ex_model and any(a in EX_ONLY for a in span):
                return EXC_ILLEGAL_ADDRESS  # 섞인 묶음은 통째로 거절 (가정)
            if ADDR_ENERGY_IMPORT in span and self.energy_tick_wh:
                self._tick_energy()
            if self.comm == "no_data":  # 답은 하지만 값이 없음
                return [0] * count
            words = self._input_words()
            return [words.get(a, 0) for a in span]
        if fc == 3:
            swap = int(self.word_order == "CDAB")
            holding = {ADDR_MODEL: int(self.ex_model), ADDR_SWAP_RS485: swap, ADDR_SWAP_ETH: swap}
            if not all(a in holding for a in span):
                return EXC_ILLEGAL_ADDRESS
            return [holding[a] for a in span]
        return EXC_ILLEGAL_FUNCTION

    def write_coil(self, address: int, value: bool) -> int | None:
        """쓰기 전용 코일 (FC 5). 켜는 값만 동작합니다."""
        if address not in WRITE_COILS:
            return EXC_ILLEGAL_ADDRESS
        if value:
            self.writes.append(WRITE_COILS[address])
            if WRITE_COILS[address] == "WH_RESET":
                self.energy_wh, self.giga = 0.0, 0
            else:
                self.max_demand_w = 0.0
        return None
