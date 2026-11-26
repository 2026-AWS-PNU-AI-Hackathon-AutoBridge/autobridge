"""여러 매뉴얼 정답표 채점 — 표준 포인트 이름으로 짝짓고 읽기 칸 5개(fc · 주소 · 자료형 · 워드 순서 · 배율)를 비교.

정답표는 `tests/eval/gold/<문서 id>.csv`(열: pointId · fc · address · type · wordOrder · scale · unit · page · where).
같은 pointId 줄이 여럿이면 대체 정답(그중 하나만 맞으면 됨)이고, fc는 `3|4`처럼 여러 값을 허용합니다.
배율은 레지스터 값에 곱해 사전 화면 단위가 되는 수입니다. 매뉴얼 원문은 담지 않습니다.
"""

from __future__ import annotations

import csv
import math
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from autobridge_ai.evaluation.gold import scale_of

FIELDS = ("fc", "address", "type", "wordOrder", "scale")
COLUMNS = ("pointId", "fc", "address", "type", "wordOrder", "scale", "unit", "page", "where")


@dataclass(frozen=True)
class GoldPoint:
    point_id: str
    fcs: frozenset[int]
    address: int
    type: str
    word_order: str | None  # 1칸 자료형은 None (순서 없음)
    scale: float
    page: int


def read_manual_gold(path: Path) -> list[GoldPoint]:
    with path.open(encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        if missing := set(COLUMNS) - set(reader.fieldnames or ()):
            raise ValueError(f"{path.name}: 정답표에 열이 없습니다: {sorted(missing)}")
        return [
            GoldPoint(
                point_id=r["pointId"].strip(),
                fcs=frozenset(int(x) for x in r["fc"].split("|")),
                address=int(r["address"]),
                type=r["type"].strip().lower(),
                word_order=None if r["wordOrder"].strip() in ("", "-") else r["wordOrder"].strip(),
                scale=float(r["scale"]),
                page=int(r["page"]),
            )
            for r in reader
        ]


def _hits(gold: GoldPoint, point: Mapping[str, Any]) -> dict[str, bool]:
    src = point.get("source") or {}
    scale = scale_of(point.get("transform") or {})
    return {
        "fc": src.get("fc") in gold.fcs,
        "address": src.get("address") == gold.address,
        "type": str(src.get("type", "")).lower() == gold.type,
        "wordOrder": gold.word_order is None or src.get("wordOrder") == gold.word_order,
        "scale": scale is not None and math.isclose(scale, gold.scale, rel_tol=1e-6),
    }


def score_profile(gold: Iterable[GoldPoint], profile: Mapping[str, Any]) -> dict[str, Any]:
    """정답 포인트마다 같은 이름의 결과 포인트를 찾아 칸을 비교합니다 (대체 정답 중 가장 많이 맞는 줄).

    - 없는 포인트: 5칸 모두 틀림 (missing)
    - 확신 오답: 틀린 칸이 있는데 초록(high) — 다른 정답 포인트의 주소를 초록으로 가져간 경우(mislabeled)도 셈
    """
    by_id: dict[str, list[GoldPoint]] = {}
    for g in gold:
        by_id.setdefault(g.point_id, []).append(g)
    points = {p["pointId"]: p for p in profile.get("points", [])}
    correct = exact = missing = wrong_high = yellow = 0
    details: dict[str, dict[str, Any]] = {}
    for pid, alts in by_id.items():
        p = points.get(pid)
        if p is None:
            missing += 1
            details[pid] = {"found": False}
            continue
        hits = max((_hits(g, p) for g in alts), key=lambda h: sum(h.values()))
        ok = sum(hits.values())
        correct += ok
        exact += ok == len(FIELDS)
        high = p.get("confidence") == "high"
        yellow += not high
        wrong_high += high and ok < len(FIELDS)
        details[pid] = {"found": True, "confidence": p.get("confidence")} | {
            f: v for f, v in hits.items() if not v
        }
    gold_at = {(g.address, g.point_id) for alts in by_id.values() for g in alts}
    addresses = {a for a, _ in gold_at}
    mislabeled = [
        p["pointId"]
        for p in points.values()
        if p.get("confidence") == "high"
        and p.get("kind") != "unclassified"
        and (p.get("source") or {}).get("address") in addresses
        and ((p["source"]["address"], p["pointId"]) not in gold_at)
        and p["pointId"] not in by_id
    ]
    n = len(by_id)
    return {
        "points": n,
        "fieldAccuracy": round(correct / (n * len(FIELDS)), 4) if n else 0.0,
        "exact": exact,
        "missing": missing,
        "yellow": yellow,
        "confidentWrong": wrong_high + len(mislabeled),
        "mislabeled": mislabeled,
        "details": details,
    }
