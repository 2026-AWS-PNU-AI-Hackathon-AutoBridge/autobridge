"""일반 가상 미터 — 가상 미터 모델(GIMAC1000)이 없는 장비의 프로파일을 시험할 때 (docs/ai/features/twin-test.md 6-6절).

GIMAC1000 가상 미터는 실제 매뉴얼의 레지스터 배치를 흉내 내므로, 다른 제조사 프로파일을 그 미터로 시험하면
엉뚱한 칸을 읽어 늘 실패하고 수리 Agent만 세 번 돌다 사람에게 넘어갑니다. 그런 장비는 프로파일의 핵심 값
4개(fc · 주소 · 자료형 · 순서 · 계산식)대로 참값을 칸에 넣는 미터로 시험합니다. 이 시험은 **프로파일 자체의
일관성**(자료형 · 두 칸 순서 · 단위 변환 식 · 범위 · 전력 검산 · 통신 지연)만 확인하고 매뉴얼과의 일치는 확인하지
못하므로, 결과는 통과여도 site_check(현장 확인)로 남깁니다. 프로파일에 없는 칸은 Modbus 예외(잘못된 주소)로
답합니다.
"""

from __future__ import annotations

import re
import struct
from dataclasses import dataclass, field

from autobridge_ai.core.validate import linear_terms
from autobridge_ai.twin.adapter import TYPES, decode
from autobridge_ai.twin.meter_model import (
    EXC_ILLEGAL_ADDRESS,
    EXC_ILLEGAL_FUNCTION,
    EXC_ILLEGAL_VALUE,
    IDENTITY,
    MAX_READ,
    MeterModel,
)
from autobridge_ai.twin.scenarios import SCENARIOS, Scenario

CORE = ("volt_avg", "curr_avg", "power_active_total", "energy_active_import")
GIMAC_CORE = {  # GIMAC1000 가상 미터의 핵심 값 칸 (fc, 주소) — 장비 이름이 없을 때 이것으로 알아봄
    "volt_avg": (4, 0),
    "curr_avg": (4, 2),
    "power_active_total": (4, 24),
    "energy_active_import": (4, 32),
}
# 일반 가상 미터로 돌리는 시나리오 — GIMAC 전용인 오류 응답 · EX 전용 칸 · Giga 카운터 넘어감은 뺌
GENERIC_SCENARIOS = tuple(
    s for s in SCENARIOS if s.probe is None and s.name in ("normal", "voltage_swing", "comm_delay")
)


def _alnum_lower(text: str | None) -> str:
    return re.sub(r"[^0-9a-z]", "", (text or "").lower())


def uses_virtual_meter(profile: dict) -> bool:
    """GIMAC1000 가상 미터로 시험할 프로파일인지: 장비 모델이 GIMAC1000이거나, 모델을 모르는데 핵심 값 칸이
    GIMAC1000 배치와 같음 (시험 fixture · 장비 이름 없는 연동)."""
    model = _alnum_lower((profile.get("device") or {}).get("model"))
    if model:
        return _alnum_lower(IDENTITY["model"]) in model
    core = {p["pointId"]: (p["source"]["fc"], p["source"]["address"]) for p in profile["points"]}
    return all(core.get(k) == v for k, v in GIMAC_CORE.items())


def encode(value: float, type_: str, word_order: str = "ABCD") -> list[int]:
    """decode(adapter)의 반대 — 값 → 칸 값들. 정수형은 반올림 · 범위 안으로 자름."""
    fmt = TYPES[type_]
    if fmt not in (">f", ">d"):
        bits = struct.calcsize(fmt) * 8
        unsigned = fmt[-1].isupper()
        lo, hi = (0, 2**bits - 1) if unsigned else (-(2 ** (bits - 1)), 2 ** (bits - 1) - 1)
        value = min(max(round(value), lo), hi)
    raw = struct.pack(fmt, value)
    words = list(struct.unpack(f">{len(raw) // 2}H", raw))
    return list(reversed(words)) if word_order == "CDAB" else words


@dataclass
class ProfileMeterModel(MeterModel):
    """프로파일의 핵심 값 칸에 참값(truth)을 넣는 미터. 시나리오(전압 변동 · Giga 넘어감 · 지연)는 그대로."""

    profile: dict = field(default_factory=dict)

    def truth(self) -> dict[str, float]:
        """참값을 프로파일 자료형 · 식으로 나타낼 수 있는 값으로 (정수형 칸은 소수가 잘림 — 16bit 정수 · 배율 1인 전류
        146.3 A는 146 A로 읽는 것이 맞음). 칸에 넣는 값과 비교하는 값이 같아야 시험이 프로파일 일관성만 봄."""
        truth = super().truth()
        for p in self.profile.get("points", []):
            if p["pointId"] not in CORE:
                continue
            src = p["source"]
            raw_k, giga_k = linear_terms(p["transform"]["expr"]) or (1.0, 0.0)
            giga_part = giga_k * self.giga if giga_k else 0.0
            raw = (truth[p["pointId"]] - giga_part) / raw_k if raw_k else truth[p["pointId"]]
            words = encode(raw, src["type"], src["wordOrder"])
            truth[p["pointId"]] = decode(words, src["type"], src["wordOrder"]) * raw_k + giga_part
        return truth

    def _words(self) -> dict[tuple[int, int], int]:
        self.advance()
        truth = self.truth()
        out: dict[tuple[int, int], int] = {}
        for p in self.profile.get("points", []):
            if p["pointId"] not in CORE:
                continue
            src, expr = p["source"], p["transform"]["expr"]
            terms = linear_terms(expr) or (1.0, 0.0)
            giga = self.giga if terms[1] else 0
            value = truth[p["pointId"]]
            if terms[1]:  # (raw + giga·10⁹)·k — 카운터 몫을 빼고 칸 값
                value -= terms[1] * giga
                g = p["transform"]["inputs"]["giga"]
                out[(g["fc"], g["address"])] = giga & 0xFFFF
            raw = value / terms[0] if terms[0] else value
            for i, w in enumerate(encode(raw, src["type"], src["wordOrder"])):
                out[(src["fc"], src["address"] + i)] = w
        return out

    def spans(self) -> list[tuple[int, int]]:
        """Modbus 서버가 만들 칸 범위 — 핵심 값 칸 앞뒤 넉넉히(묶음 읽기 MAX_READ) 이어 붙인 (시작, 칸 수)."""
        used = sorted({a for _, a in self._words()})
        out: list[list[int]] = []
        for a in used:
            lo, hi = max(0, a - MAX_READ), a + MAX_READ
            if out and lo <= out[-1][1]:
                out[-1][1] = max(out[-1][1], hi)
            else:
                out.append([lo, hi])
        return [(lo, hi - lo) for lo, hi in out]

    def read(self, fc: int, address: int, count: int) -> list[int] | int:
        if fc not in (3, 4):
            return EXC_ILLEGAL_FUNCTION
        if not 1 <= count <= MAX_READ:
            return EXC_ILLEGAL_VALUE
        if (
            fc == 4
            and self.energy_tick_wh
            and any(
                p["pointId"] == "energy_active_import"
                and p["source"]["fc"] == fc
                and address <= p["source"]["address"] < address + count
                for p in self.profile.get("points", [])
            )
        ):
            self._tick_energy()
        words = self._words()
        span = [(fc, a) for a in range(address, address + count)]
        if not all(k in words for k in span):
            return EXC_ILLEGAL_ADDRESS  # 프로파일에 없는 칸 — 묶음은 통째로 거절 (어댑터가 하나씩 다시 읽음)
        return [0] * count if self.comm == "no_data" else [words[k] for k in span]

    def write_coil(self, address: int, value: bool) -> int | None:
        return EXC_ILLEGAL_ADDRESS


def generic_scenarios(profile: dict) -> tuple[Scenario, ...]:
    """일반 가상 미터 시나리오 — 시나리오마다 ProfileMeterModel을 새로 만듦."""
    return tuple(
        _GenericScenario(
            s.name, s.label_ko, s.prepare, delay_s=s.delay_s, site_check=True, profile=profile
        )
        for s in GENERIC_SCENARIOS
    )


@dataclass(frozen=True)
class _GenericScenario(Scenario):
    profile: dict = field(default_factory=dict, compare=False, hash=False)

    def build(self) -> MeterModel:
        return ProfileMeterModel(delay_s=self.delay_s, profile=self.profile)


def twin_scenarios(profile: dict) -> tuple[Scenario, ...]:
    """이 프로파일(고장을 넣기 전 원본)을 시험할 시나리오 — GIMAC1000이면 그 가상 미터 6종, 아니면 원본의
    핵심 값 칸으로 만든 일반 가상 미터 3종 (고장을 넣은 사본을 시험해도 미터는 원본대로 값을 냄)."""
    if uses_virtual_meter(profile):
        return SCENARIOS
    core = profile | {"points": [p for p in profile["points"] if p["pointId"] in CORE]}
    return generic_scenarios(core)
