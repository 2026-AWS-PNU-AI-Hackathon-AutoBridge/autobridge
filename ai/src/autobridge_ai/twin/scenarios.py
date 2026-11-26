"""가상 미터 시나리오 6종 (docs/ai/features/twin-test.md 6절).

새 MeterModel을 만들고(`build`) 읽기 라운드마다 상태를 바꿉니다(`prepare`). `probe`는 오류 코드 확인.
"""

from __future__ import annotations

import math
import random
from collections.abc import Callable
from dataclasses import dataclass

from autobridge_ai.twin.meter_model import EXC_ILLEGAL_ADDRESS, MeterModel

ROUNDS = 3  # 시나리오마다 읽는 횟수


def daily_curr(hour: float) -> float:
    """하루 전력 사용 곡선 — 낮(6~18시)에 높고 밤에 낮음."""
    return 40.0 + 110.0 * max(0.0, math.sin(math.pi * (hour - 6) / 12))


def _normal(model: MeterModel, rnd: int) -> None:
    model.curr = daily_curr((3, 13, 21)[rnd % 3])


def _voltage_swing(model: MeterModel, rnd: int) -> None:
    noise = random.Random(rnd)  # noqa: S311 — 시험용 잡음, 재현되게 고정 시드
    model.volt = 220.9 + noise.uniform(-11.0, 11.0)
    model.curr = daily_curr(13) + noise.uniform(-2.0, 2.0)


def _old_meter(model: MeterModel, rnd: int) -> None:
    if rnd == 0:  # 읽는 도중 10억 Wh를 넘어 Giga 카운터가 1 오름
        model.giga, model.energy_wh, model.energy_tick_wh = 2, 999_996_000.0, 3_000.0


def _unchanged(model: MeterModel, rnd: int) -> None: ...


@dataclass(frozen=True)
class Scenario:
    name: str  # 계약 Scenario.name
    label_ko: str
    prepare: Callable[[MeterModel, int], None]
    ex_model: bool = True
    delay_s: float = 0.0
    probe: tuple[int, int, int] | None = None  # (fc, address, 기대 예외 코드)
    site_check: bool = False  # 매뉴얼에 없는 동작을 가정함 → 통과해도 결과는 site_check

    def build(self) -> MeterModel:
        return MeterModel(ex_model=self.ex_model, delay_s=self.delay_s)


SCENARIOS: tuple[Scenario, ...] = (
    Scenario("normal", "정상", _normal),
    Scenario("voltage_swing", "전압 변동", _voltage_swing),
    Scenario("old_meter", "오래된 미터 (Giga 넘어감)", _old_meter),
    Scenario("error_response", "오류 응답", _unchanged, probe=(4, 600, EXC_ILLEGAL_ADDRESS)),
    Scenario(
        "ex_only",
        "EX 전용 값 (기본 모델)",
        _unchanged,
        ex_model=False,
        probe=(4, 48, EXC_ILLEGAL_ADDRESS),
        site_check=True,
    ),
    Scenario("comm_delay", "통신 지연", _unchanged, delay_s=0.2),
)
