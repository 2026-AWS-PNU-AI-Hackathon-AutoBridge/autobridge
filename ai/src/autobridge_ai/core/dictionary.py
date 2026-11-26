"""표준 포인트 사전 (dictionary.yaml) — 표준 이름 · 화면 단위 · Haystack 태그 · BACnet 단위."""

import re
from functools import lru_cache
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, model_validator

DICTIONARY_PATH = Path(__file__).with_name("dictionary.yaml")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Unit(_Strict):
    bacnet: str  # BACnet 단위 이름 (Bacnet.units 칸에 그대로)
    number: int  # BACnetEngineeringUnits 번호


class Conversion(_Strict):
    to: str
    factor: float


class StandardPoint(_Strict):
    labelKo: str  # noqa: N815 — yaml 칸 이름 그대로
    unit: str
    tags: tuple[str, ...]
    values: dict[str, str] = {}  # Haystack Str 태그 (phaseVolt: L1-N 등)
    # 후보 조건: 줄 이름에 묶음마다 말 하나 이상 (예: [[max, 최대], [디멘드, demand]]). 없으면 조건 없음
    match: tuple[tuple[str, ...], ...] = ()
    # 확신 조건: 줄 이름 · 설명에 묶음마다 말 하나 이상이 없으면 후보로는 두되 확인 필요 (예: 평균 · import)
    confirm: tuple[tuple[str, ...], ...] = ()
    # 양 낱말: 단위 칸이 빈 줄(역률 · '---')에서 후보를 좁히는 말 (하나라도 이름에 있으면 후보)
    names: tuple[str, ...] = ()
    # 뒤로 미룰 말: 여러 줄이 이 이름을 고르면 이 말이 든 줄은 나중 (평균 전압의 선간 평균 'L-L Avg')
    avoid: tuple[str, ...] = ()

    def words(self) -> set[str]:
        """match에 든 말 전부 (소문자)."""
        return {w.lower() for group in self.match for w in group}


class Dictionary(_Strict):
    version: int
    units: dict[str, Unit]
    conversions: dict[str, Conversion]
    required: tuple[str, ...]
    points: dict[str, StandardPoint]
    # 파생 값 말(디멘드 · THD · 최대 등). 이 말이 든 줄은 같은 말을 match에 가진 포인트만 후보
    qualifiers: tuple[str, ...] = ()
    # 원래 값의 일부 · 다른 값을 뜻하는 말(요금제 · 구간 · 사분면 …). 이름에 있으면 후보 없음 (표 제목은 보지 않음)
    partial: tuple[str, ...] = ()
    aliases: dict[
        str, str
    ] = {}  # 매뉴얼 단위 표기(소문자) → units · conversions 이름 ("" = 단위 없음)

    @model_validator(mode="after")
    def _consistent(self) -> "Dictionary":
        for pid, p in self.points.items():
            if p.unit not in self.units:
                raise ValueError(f"{pid}: 단위 {p.unit!r}가 units에 없습니다")
            if not {"point", "sensor"} <= set(p.tags):
                raise ValueError(f"{pid}: Haystack 태그에 sensor · point가 없습니다")
        for raw, c in self.conversions.items():
            if c.to not in self.units:
                raise ValueError(f"{raw}: 변환 단위 {c.to!r}가 units에 없습니다")
        if loose := {w for p in self.points.values() for w in p.words()} - {
            q.lower() for q in self.qualifiers
        }:
            raise ValueError(f"match의 말이 qualifiers에 없습니다: {sorted(loose)}")
        if bad := {
            a: u
            for a, u in self.aliases.items()
            if u and u not in self.units and u not in self.conversions
        }:
            raise ValueError(f"aliases의 단위가 units · conversions에 없습니다: {bad}")
        if missing := set(self.required) - set(self.points):
            raise ValueError(f"필수 포인트가 사전에 없습니다: {sorted(missing)}")
        return self

    def canonical_unit(self, unit: str | None) -> str:
        """매뉴얼 단위 표기 → 사전 이름 (Volt → V, VAr → Var, No unit → ""). 모르는 표기는 그대로."""
        u = (unit or "").strip()
        if u.lower() not in self.aliases and (bare := re.sub(r"\(.*?\)|\*.*$", "", u).strip()):
            u = bare  # kWh(+) · Volt*10 → kWh · Volt (부호 · 배율 표시는 원문 근거에 남음)
        return self.aliases.get(u.lower(), u)

    def bacnet_units(self, unit: str) -> str | None:
        """화면 단위 → BACnet 단위 이름 (사전에 없으면 None)."""
        u = self.units.get(unit)
        return u.bacnet if u else None


def load_dictionary(path: Path = DICTIONARY_PATH) -> Dictionary:
    return Dictionary.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))


@lru_cache
def get_dictionary() -> Dictionary:
    """기본 사전 (한 번 읽어 재사용)."""
    return load_dictionary()
