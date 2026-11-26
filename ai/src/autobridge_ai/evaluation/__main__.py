"""poe eval — 정답표 채점 → 기준선 비교 (--write-baseline이면 기준선 갱신).

종료 코드: 0 통과 · 1 정확도 회귀 · 2 입력 · 설정 오류."""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from autobridge_ai.evaluation.baseline import (
    BaselineMismatchError,
    compare,
    make_baseline,
    read_baseline,
    write_baseline,
)
from autobridge_ai.evaluation.dry_run import predict_dry_run
from autobridge_ai.evaluation.gold import SPLITS, read_doc_lines, read_gold, rows_from_profile
from autobridge_ai.evaluation.manual_gold import read_manual_gold, score_profile
from autobridge_ai.evaluation.score import Key, Row, score

Predict = Callable[[list[str]], dict[str, dict[str, Any]]]  # docKey 목록 → docKey별 ProfileDoc


def predict_with_pipeline(doc_keys: list[str]) -> dict[str, dict[str, Any]]:
    """결과 없이 부른 경우 — 이 도구는 문서를 직접 읽지 않습니다 (실제 Bedrock 측정은 poe measure --manual)."""
    raise NotImplementedError(
        "채점할 결과가 없습니다 — --predictions <docKey>=<ProfileDoc JSON>으로 결과를 넘기거나, "
        "실제 Bedrock 읽기 측정은 poe measure --manual <docKey>=<PDF>를 쓰세요"
    )


def _pairs(specs: Sequence[str], option: str) -> dict[str, Path]:
    out = {}
    for spec in specs:
        doc_key, sep, path = spec.partition("=")
        if not sep:
            raise ValueError(f"{option}는 docKey=경로 모양이어야 합니다: {spec!r}")
        out[doc_key] = Path(path)
    return out


def load_predictions(specs: Sequence[str]) -> Predict:
    """`docKey=경로` 목록 → 미리 만든 ProfileDoc을 돌려주는 Predict."""
    docs = {
        k: json.loads(p.read_text(encoding="utf-8"))
        for k, p in _pairs(specs, "--predictions").items()
    }
    return lambda doc_keys: {k: docs[k] for k in doc_keys if k in docs}


def evaluate_once(
    gold_path: Path, split: str, predict: Predict, doc_lines: Sequence[str] = ()
) -> dict[str, Any]:
    """doc_lines(`docKey=경로`)가 채점 문서 전부에 있을 때만 없는 줄 생성을 셉니다 (없으면 null)."""
    gold_all = read_gold(gold_path)
    gold = read_gold(gold_path, split)
    doc_keys = sorted({g.key[0] for g in gold})
    predicted: list[Row] = []
    for doc_key, profile in predict(doc_keys).items():
        predicted += rows_from_profile(doc_key, profile)
    paths = _pairs(doc_lines, "--doc-lines")
    lines: list[Key] | None = None
    if set(doc_keys) <= set(paths):
        lines = [key for k in doc_keys for key in read_doc_lines(k, paths[k])]
    return score(gold, predicted, skip=[g.key for g in gold_all], doc_lines=lines).metrics()


def parse_args(argv: Sequence[str] | None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(prog="poe eval", description=__doc__)
    ap.add_argument("--gold", type=Path, default=Path("data/gold.csv"))
    ap.add_argument("--split", choices=SPLITS, default="dev")
    ap.add_argument("--baseline", type=Path, default=Path("data/baseline.json"))
    ap.add_argument("--max-drop", type=float, default=2.0, help="칸 정확도 허용 하락 (%%p)")
    ap.add_argument("--max-confident-wrong-increase", type=int, default=0)
    ap.add_argument("--retry", type=int, default=0, help="회귀면 처음부터 다시 채점할 횟수")
    ap.add_argument("--write-baseline", action="store_true", help="비교하지 않고 기준선을 씀")
    ap.add_argument(
        "--predictions",
        action="append",
        default=[],
        metavar="DOCKEY=PATH",
        help="파이프라인 대신 미리 만든 ProfileDoc JSON (여러 번)",
    )
    ap.add_argument(
        "--dry-run",
        action="store_true",
        help="정답표 · 파이프라인 전 CI용 — fixture에 읽기 오류를 넣고 core 규칙 검사로 노랑을 켠 결과",
    )
    ap.add_argument(
        "--gold-dir",
        type=Path,
        help="여러 매뉴얼 정답표 폴더(<문서 id>.csv) — --predictions <문서 id>=<ProfileDoc>를 표준 이름으로 채점",
    )
    ap.add_argument(
        "--doc-lines",
        action="append",
        default=[],
        metavar="DOCKEY=PATH",
        help="문서 줄 목록 JSON [[쪽, 줄], …] — 있어야 없는 줄 생성을 셈 (여러 번)",
    )
    return ap.parse_args(argv)


def score_manuals(gold_dir: Path, specs: Sequence[str]) -> dict[str, Any]:
    """문서마다 정답표(gold_dir/<id>.csv)로 채점 + 전체 칸 정확도 · 확신 오답 합계."""
    out: dict[str, Any] = {}
    for doc_id, path in _pairs(specs, "--predictions").items():
        gold = gold_dir / f"{doc_id}.csv"
        if not gold.is_file():
            raise ValueError(f"정답표가 없습니다: {gold}")
        got = score_profile(read_manual_gold(gold), json.loads(path.read_text(encoding="utf-8")))
        out[doc_id] = {k: v for k, v in got.items() if k != "details"}
    n = sum(r["points"] for r in out.values())
    acc = sum(r["fieldAccuracy"] * r["points"] for r in out.values())
    out["total"] = {
        "points": n,
        "fieldAccuracy": round(acc / n, 4) if n else 0.0,
        "confidentWrong": sum(r["confidentWrong"] for r in out.values()),
    }
    return out


def main(argv: Sequence[str] | None = None, predict: Predict | None = None) -> int:
    args = parse_args(argv)
    if args.gold_dir is not None:
        try:
            print(json.dumps(score_manuals(args.gold_dir, args.predictions), ensure_ascii=False))
        except (ValueError, OSError, KeyError) as e:
            print(f"오류: {e}", file=sys.stderr)
            return 2
        return 0
    if not args.gold.is_file():
        print(f"정답표가 없습니다: {args.gold}", file=sys.stderr)
        return 2
    try:
        if predict is None and args.dry_run:
            predict = predict_dry_run
        elif predict is None:
            predict = (
                load_predictions(args.predictions) if args.predictions else predict_with_pipeline
            )
        for attempt in range(args.retry + 1):
            metrics = evaluate_once(args.gold, args.split, predict, args.doc_lines)
            print(json.dumps(metrics, ensure_ascii=False))
            if args.write_baseline:
                write_baseline(args.baseline, make_baseline(args.gold, args.split, metrics))
                print(f"기준선을 썼습니다: {args.baseline}")
                return 0
            reasons = compare(
                read_baseline(args.baseline),
                args.gold,
                args.split,
                metrics,
                args.max_drop,
                args.max_confident_wrong_increase,
            )
            if not reasons:
                print(f"기준선({args.baseline})과 비교: 통과")
                return 0
            print(f"정확도 회귀 (시도 {attempt + 1}/{args.retry + 1}): " + " · ".join(reasons))
    except (BaselineMismatchError, NotImplementedError, ValueError, OSError, KeyError) as e:
        print(f"오류: {e}", file=sys.stderr)
        return 2
    return 1


if __name__ == "__main__":
    sys.exit(main())
