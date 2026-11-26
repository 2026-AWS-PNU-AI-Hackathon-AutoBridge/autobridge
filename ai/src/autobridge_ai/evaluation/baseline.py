"""기준선(data/baseline.json) 쓰기 · 비교 — CI 정확도 회귀가 쓴다."""

from __future__ import annotations

import hashlib
import json
from decimal import Decimal
from pathlib import Path
from typing import Any

from autobridge_ai.settings import get_models


def gold_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def make_baseline(gold: Path, split: str, metrics: dict[str, Any]) -> dict[str, Any]:
    """기준선 = 어떤 정답표 · split · 모델로 낸 지표인지 + 지표."""
    models = get_models()
    return {
        "gold": gold.as_posix(),
        "goldSha256": gold_sha256(gold),
        "split": split,
        "models": {role: getattr(models, role).model_id for role in ("reading", "interpret")},
        "metrics": metrics,
    }


def write_baseline(path: Path, baseline: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(baseline, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def read_baseline(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


class BaselineMismatchError(Exception):
    """기준선이 다른 정답표 · split으로 만들어져 비교할 수 없음 → --write-baseline으로 다시 씀."""


def compare(
    baseline: dict[str, Any],
    gold: Path,
    split: str,
    metrics: dict[str, Any],
    max_drop: float,
    max_confident_wrong_increase: int,
) -> list[str]:
    """회귀 사유 목록 (비어 있으면 통과). max_drop은 칸 정확도 %p."""
    if baseline.get("goldSha256") != gold_sha256(gold) or baseline.get("split") != split:
        raise BaselineMismatchError(
            f"기준선은 {baseline.get('gold')}(split={baseline.get('split')})로 만들어졌습니다 — "
            "정답표가 바뀌었으면 --write-baseline으로 기준선을 다시 쓰세요"
        )
    base = baseline["metrics"]
    reasons = []
    # 십진수로 비교 — 1.0 − 0.98을 부동소수로 빼면 2.0000000000000018%p가 되어 허용폭과 같은 하락이 실패함
    drop = (Decimal(str(base["fieldAccuracy"])) - Decimal(str(metrics["fieldAccuracy"]))) * 100
    if drop > Decimal(str(max_drop)):
        reasons.append(
            f"칸 정확도 {base['fieldAccuracy']:.4f} → {metrics['fieldAccuracy']:.4f} "
            f"({drop:f}%p 하락 > {max_drop}%p)"
        )
    increase = metrics["confidentWrong"] - base["confidentWrong"]
    if increase > max_confident_wrong_increase:
        reasons.append(
            f"확신 오답 {base['confidentWrong']} → {metrics['confidentWrong']}건 "
            f"(+{increase} > +{max_confident_wrong_increase})"
        )
    return reasons
