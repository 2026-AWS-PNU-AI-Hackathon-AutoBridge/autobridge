"""채점 — 정답 줄과 결과 줄을 (문서, 근거 쪽, 원문 줄 번호)로 짝짓고 7칸을 비교합니다.

순수 함수만 둡니다 (Bedrock · 파일 없음). 규칙은 docs/ai/features/evaluation.md 6절."""

from __future__ import annotations

import math
import random
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

FIELDS = ("address", "fc", "count", "type", "scale", "unit", "pointId")  # 채점하는 칸 7개
BOOTSTRAP_ROUNDS = 1000
BOOTSTRAP_SEED = 0
# 정규화 표 (gold 버전과 함께 고정) — 자료형 표기 → 사전 표기 (validate.TYPE_COUNT)
TYPE_ALIASES = {
    "int16u": "uint16", "u16": "uint16", "word": "uint16", "int16s": "int16", "s16": "int16",
    "int32u": "uint32", "u32": "uint32", "int32s": "int32", "s32": "int32",
    "float": "float32", "real": "float32", "f32": "float32", "ieee754": "float32",
    "f004": "float32", "f037": "uint32", "f038": "int16", "double": "float64",
}  # fmt: skip

Key = tuple[str, int, int]  # (docKey, 근거 쪽, 원문 줄 번호)


@dataclass(frozen=True)
class Row:
    """한 줄의 7칸 + 짝짓기 열쇠. 결과 줄이면 confidence(high 초록 · review 노랑)가 있습니다."""

    key: Key
    values: Mapping[str, Any]
    confidence: str | None = None


@dataclass
class Score:
    rows: int  # 정답 줄 수
    fields_correct: int = 0
    rows_exact: int = 0
    missing: int = 0  # 짝 없는 정답 줄 (7칸 모두 틀림)
    fabricated: int | None = None  # 문서에 없는 줄 생성 (문서 줄 목록이 없으면 셀 수 없음 = None)
    duplicates: int = 0  # 같은 줄의 두 번째 결과 줄
    confident_wrong: int = 0  # 틀린 칸이 있는데 초록(high)인 줄
    yellow: int = 0  # 짝지은 결과 줄 가운데 노랑
    yellow_wrong: int = 0  # 노랑 가운데 실제로 틀린 줄
    matched: int = 0
    per_field: dict[str, int] = field(default_factory=lambda: dict.fromkeys(FIELDS, 0))
    per_row: list[int] = field(default_factory=list)  # 줄마다 맞은 칸 수 (부트스트랩용)

    def metrics(self) -> dict[str, Any]:
        n = len(FIELDS)
        return {
            "rows": self.rows,
            "fieldAccuracy": _ratio(self.fields_correct, self.rows * n),
            "fieldAccuracyCi95": _ci([c / n for c in self.per_row]),
            "rowExactRate": _ratio(self.rows_exact, self.rows),
            "rowExactCi95": _ci([float(c == n) for c in self.per_row]),
            "confidentWrong": self.confident_wrong,
            "yellowRate": _ratio(self.yellow, self.matched),
            "yellowHitRate": _ratio(self.yellow_wrong, self.yellow),
            "missingRows": self.missing,
            "fabricatedRows": self.fabricated,
            "duplicateRows": self.duplicates,
            "perField": {f: _ratio(c, self.rows) for f, c in self.per_field.items()},
        }


def _ratio(a: int, b: int) -> float:
    return round(a / b, 4) if b else 0.0


def _ci(samples: list[float]) -> list[float]:
    """줄 단위로 1,000번 다시 뽑은 평균의 95% 구간 (씨앗 고정)."""
    if not samples:
        return [0.0, 0.0]
    rng = random.Random(BOOTSTRAP_SEED)  # noqa: S311 — 재현용 씨앗 (보안 용도 아님)
    k = len(samples)
    means = sorted(sum(rng.choices(samples, k=k)) / k for _ in range(BOOTSTRAP_ROUNDS))
    lo, hi = int(0.025 * BOOTSTRAP_ROUNDS), int(0.975 * BOOTSTRAP_ROUNDS) - 1
    return [round(means[lo], 4), round(means[hi], 4)]


def _int(value: Any) -> int:
    """번호 칸: `0x`로 시작하면 16진수, 나머지 글자는 10진수 (`04` = 4)."""
    if isinstance(value, str):
        v = value.strip().lower()
        return int(v, 16) if v.startswith("0x") else int(v, 10)
    return int(value)


def normalize(name: str, value: Any) -> Any:
    """자료형은 사전 표기, 단위는 대소문자 · 공백 무시, 배율은 수치, 번호 칸은 정수."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    try:
        if name == "type":
            t = "".join(str(value).lower().split()).replace("_", "").replace("-", "")
            return TYPE_ALIASES.get(t, t)
        if name == "unit":
            return "".join(str(value).split()).lower()
        if name == "scale":
            return float(value)
        if name in ("address", "fc", "count"):
            return _int(value)
    except ValueError:
        return None
    return str(value).strip()


def same(name: str, gold: Any, pred: Any) -> bool:
    g, p = normalize(name, gold), normalize(name, pred)
    if g is None or p is None:
        return False
    if name == "scale":
        return math.isclose(g, p, rel_tol=1e-9)
    return g == p


def score(
    gold: Iterable[Row],
    predicted: Iterable[Row],
    skip: Iterable[Key] = (),
    doc_lines: Iterable[Key] | None = None,
) -> Score:
    """정답 줄마다 짝을 찾아 7칸을 비교합니다.

    - 짝 없는 정답 줄: 7칸 모두 틀림 (missing으로도 셈)
    - skip: 이번 채점 대상이 아닌 정답 줄 열쇠 (다른 split) — 그 결과 줄은 어디에도 넣지 않음
    - doc_lines: 문서에 실제로 있는 줄의 열쇠 전부. 정답표 밖이지만 문서에 있는 결과 줄은 넘기고,
      문서에 없는 결과 줄만 없는 줄 생성(fabricated)으로 셈. None이면 셀 수 없어 fabricated=None
    - 같은 열쇠의 두 번째 결과 줄: duplicates (첫 줄만 채점)
    """
    gold = list(gold)
    gold_keys = {g.key for g in gold}
    skipped = set(skip) - gold_keys
    known = None if doc_lines is None else set(doc_lines) | gold_keys
    s = Score(len(gold), fabricated=None if known is None else 0)
    by_key: dict[Key, Row] = {}
    for p in predicted:
        if p.key in skipped:
            continue
        if p.key in by_key:
            s.duplicates += 1
        elif p.key in gold_keys:
            by_key[p.key] = p
        elif known is not None and p.key not in known:
            s.fabricated = (s.fabricated or 0) + 1
    s.matched = len(by_key)
    for g in gold:
        p = by_key.get(g.key)
        ok = [f for f in FIELDS if p and same(f, g.values.get(f), p.values.get(f))]
        s.per_row.append(len(ok))
        s.fields_correct += len(ok)
        for f in ok:
            s.per_field[f] += 1
        if p is None:
            s.missing += 1
            continue
        wrong = len(ok) < len(FIELDS)
        s.rows_exact += not wrong
        if p.confidence == "review":
            s.yellow += 1
            s.yellow_wrong += wrong
        elif wrong:
            s.confident_wrong += 1
    return s
