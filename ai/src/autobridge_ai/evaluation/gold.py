"""채점 입력 — 정답표 CSV · ProfileDoc 포인트 · 문서 줄 목록을 채점 줄(Row)로 바꿉니다."""

from __future__ import annotations

import csv
import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from autobridge_ai.evaluation.score import FIELDS, Key, Row
from autobridge_ai.twin.adapter import evaluate

GOLD_COLUMNS = (
    "register", "address", "fc", "count", "type", "scale", "unit",
    "pointId", "labelKo", "docKey", "page", "line", "split",
)  # fmt: skip
SPLITS = ("dev", "sealed")


def scale_of(transform: Mapping[str, Any]) -> float | None:
    """계산식의 raw 배율 = f(raw=1) − f(raw=0), 다른 입력(giga 등)은 0."""
    expr = transform.get("expr")
    if not expr:
        return None
    zeros = dict.fromkeys(transform.get("inputs") or {}, 0.0) | {"giga": 0.0}
    try:
        return evaluate(expr, **zeros, raw=1.0) - evaluate(expr, **zeros, raw=0.0)
    except (ValueError, SyntaxError, ZeroDivisionError):
        return None


def rows_from_profile(doc_key: str, profile: Mapping[str, Any]) -> list[Row]:
    """ProfileDoc(camelCase dict)의 points → 결과 줄. 근거 줄 번호가 없는 포인트는 짝지을 수 없어 뺍니다."""
    rows = []
    for p in profile.get("points", []):
        ev, src = p.get("evidence") or {}, p.get("source") or {}
        if ev.get("row") is None:
            continue
        values = {f: src.get(f) for f in ("address", "fc", "count", "type")}
        values |= {
            "scale": scale_of(p.get("transform") or {}),
            "unit": p.get("unit"),
            "pointId": p.get("pointId"),
        }
        rows.append(Row((doc_key, int(ev["page"]), int(ev["row"])), values, p.get("confidence")))
    return rows


def read_gold(path: Path, split: str | None = None) -> list[Row]:
    """정답표 CSV(GOLD_COLUMNS) → 정답 줄. split을 주면 그 줄만."""
    with path.open(encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        if missing := set(GOLD_COLUMNS) - set(reader.fieldnames or ()):
            raise ValueError(f"정답표에 열이 없습니다: {sorted(missing)}")
        rows = []
        for r in reader:
            if r["split"] not in SPLITS:
                raise ValueError(f"split은 {SPLITS} 중 하나여야 합니다: {r['split']!r}")
            if split is None or r["split"] == split:
                key = (r["docKey"], int(r["page"]), int(r["line"]))
                rows.append(Row(key, {f: r[f] for f in FIELDS}))
    if len({r.key for r in rows}) != len(rows):
        raise ValueError("정답표에 (docKey, page, line)이 겹치는 줄이 있습니다")
    return rows


def read_doc_lines(doc_key: str, path: Path) -> list[Key]:
    """문서 줄 목록 JSON(`[[쪽, 줄 번호], …]`, 코드가 원문에서 뽑은 표 줄) → 열쇠 목록."""
    pairs = json.loads(path.read_text(encoding="utf-8"))
    return [(doc_key, int(page), int(line)) for page, line in pairs]
