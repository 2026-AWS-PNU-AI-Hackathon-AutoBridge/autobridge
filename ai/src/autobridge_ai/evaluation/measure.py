"""측정 — 정답표 정확도 · 켬/끔 · 모델 비교 · 가상 시험 · 고장 탐지 → 공개 계약 TestSummary(D1) 모양.

uv run poe measure [--write]. 채점은 evaluation.score, 시험은 twin을 그대로 부릅니다.
정답표(data/gold.csv)가 없으면 poe eval --dry-run과 같은 fixture 정답표 · 결과로 잽니다 (docs/ai/features/twin-test.md 6-5절).
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from autobridge_ai.contracts.message_models import ProfileDoc
from autobridge_ai.core.validate import validate_profile
from autobridge_ai.evaluation import dry_run
from autobridge_ai.evaluation.__main__ import (
    Predict,
    evaluate_once,
    load_predictions,
    predict_with_pipeline,
)
from autobridge_ai.evaluation.gold import read_gold, rows_from_profile
from autobridge_ai.evaluation.score import FIELDS, Key, Row, same, score
from autobridge_ai.store.results import put_summary
from autobridge_ai.twin.faults import FAULTS, inject, run_fault_matrix
from autobridge_ai.twin.run_twin_test import run_twin_test

HEATMAP_COLS = ("번호", "명령", "칸", "형식", "배율", "단위", "이름")  # FIELDS 순서 (계약 D1 예시)
FIXTURE_GOLD = Path("tests/fixtures/gold_gimac1000.csv")
PRICING = Path("config/pricing.json")  # Bedrock 가격표 (date 칸이 기준일)


@dataclass(frozen=True)
class ModelRun:
    """모델 하나로 만든 결과(docKey → ProfileDoc, 없으면 정확도 null)와 그 AI 호출 기록(JSON 줄)."""

    model: str  # config/models.yaml의 model_id
    records: Sequence[dict[str, Any]]
    predictions: dict[str, dict[str, Any]] | None = None


def _registers(gold: Path) -> dict[Key, str]:
    with gold.open(encoding="utf-8", newline="") as f:
        return {
            (r["docKey"], int(r["page"]), int(r["line"])): r["register"] for r in csv.DictReader(f)
        }


def accuracy(
    gold: Path,
    split: str,
    predict: Predict | None = None,
    *,
    predicted: Sequence[Row] | None = None,
    doc_keys: Sequence[str] | None = None,
) -> dict[str, Any]:
    """정답표 채점 + 색 지도 · 확신 오답 줄 + 노랑을 끈 확신 오답 수.

    결과는 predict(docKey → ProfileDoc) 또는 이미 만든 결과 줄(predicted). doc_keys를 주면 그 문서의
    정답 줄만 채점합니다 (처리하지 않은 문서 줄이 짝 없는 줄로 세지지 않게)."""
    gold_rows = [g for g in read_gold(gold, split) if doc_keys is None or g.key[0] in doc_keys]
    if predicted is None:
        if predict is None:
            raise ValueError("predict 또는 predicted가 있어야 합니다")
        predicted = [
            row
            for doc_key, profile in predict(sorted({g.key[0] for g in gold_rows})).items()
            for row in rows_from_profile(doc_key, profile)
        ]
    skip = [g.key for g in read_gold(gold)]
    metrics = score(gold_rows, predicted, skip=skip).metrics()
    all_green = [Row(p.key, p.values, "high") for p in predicted]
    first: dict[Key, Row] = {}
    for p in predicted:
        first.setdefault(p.key, p)
    labels, wrong, confident, registers = [], [], [], _registers(gold)
    for i, g in enumerate(gold_rows):
        p, label = first.get(g.key), registers[g.key]
        bad = [j for j, f in enumerate(FIELDS) if not (p and same(f, g.values[f], p.values.get(f)))]
        labels.append(label)
        wrong += [[i, j] for j in bad]
        if p and bad and p.confidence != "review":
            confident.append(label)
    return {
        "accuracy": {
            "value": metrics["fieldAccuracy"],
            "rows": metrics["rows"],
            "cells": metrics["rows"] * len(FIELDS),
        },
        "confidentErrors": confident,
        "heatmap": {"rows": labels, "cols": list(HEATMAP_COLS), "wrong": wrong},
        "rulesOffConfidentWrong": score(gold_rows, all_green, skip=skip).metrics()[
            "confidentWrong"
        ],
    }


def rule_caught(profile: dict[str, Any]) -> set[str]:
    """규칙 검사(core validate)만으로 잡힌 고장 — 원본에 없던 문제가 하나라도 새로 나오면 잡힘."""
    pages = dry_run.pages_of(profile)

    def issues(doc: dict) -> set:
        return {
            (i.point_id, i.code) for i in validate_profile(ProfileDoc.model_validate(doc), pages)
        }

    base = issues(profile)
    return {f for f in FAULTS if issues(inject(profile, f)) - base}


def model_scores(gold: Path, split: str, runs: Sequence[ModelRun], pricing: dict) -> list[dict]:
    """계약 ModelScore — 정확도는 evaluation.score 채점, 시간 · 비용은 AI 호출 기록(latencyMs · 토큰 × 단가)."""
    out = []
    for run in runs:
        price = pricing["models"][run.model.rsplit(".", 1)[-1]]
        cost = sum(
            (r["inputTokens"] - r.get("cacheReadTokens", 0) - r.get("cacheWriteTokens", 0))
            * price["input"]
            + r.get("cacheWriteTokens", 0) * price["cacheWrite"]
            + r.get("cacheReadTokens", 0) * price["cacheRead"]
            + r["outputTokens"] * price["output"]
            for r in run.records
        )
        acc = None
        if run.predictions is not None:
            docs = run.predictions
            acc = evaluate_once(
                gold, split, lambda keys, d=docs: {k: d[k] for k in keys if k in d}
            )["fieldAccuracy"]
        elapsed = round(sum(r.get("latencyMs", 0) for r in run.records) / 1000, 3)
        out.append(
            {
                "model": run.model,
                "accuracy": acc,
                "elapsedS": elapsed,
                "costUsd": round(cost / 1e6, 6),
            }
        )
    return out


def measure(
    profile: dict[str, Any],
    *,
    gold: Path,
    split: str,
    predict: Predict | None = None,
    predicted: Sequence[Row] | None = None,
    doc_keys: Sequence[str] | None = None,
    models: Sequence[dict] = (),
    onoff: Sequence[dict] = (),
    scope: str = "all",
) -> dict[str, Any]:
    """측정 한 번 → TestSummary (measured=true). series는 작업 화면의 시계열이라 여기서는 null.

    predicted · doc_keys: 실제 Bedrock 전부 켬 결과 줄과 그 문서(onoff.measure_bedrock) — 주 지표를 이것으로
    채점하고, 노랑이 두 번 읽기에서 오므로 규칙 검사 켬/끔 줄은 넣지 않습니다.
    onoff: 실제 Bedrock 조건별 켬/끔 — 규칙 검사 · 가상 미터 켬/끔 뒤에 붙임."""
    acc = accuracy(gold, split, predict, predicted=predicted, doc_keys=doc_keys)
    twin = run_twin_test(profile)
    per_fault = [run_fault_matrix(profile, (f,)) for f in FAULTS]
    twin_caught = {f for f, d in zip(FAULTS, per_fault, strict=True) if d["caught"]}
    rules = rule_caught(profile)
    checks = [
        ("가상 미터 시험 끔 · 고장 탐지", len(rules)),
        ("가상 미터 시험 켬 · 고장 탐지", len(rules | twin_caught)),
    ]
    if predicted is None:  # 노랑이 규칙 검사에서 옴 (dry-run · --predictions)
        checks[:0] = [
            ("규칙 검사 끔 · 확신 오답", acc["rulesOffConfidentWrong"]),
            ("규칙 검사 켬 · 확신 오답", len(acc["confidentErrors"])),
        ]
    return {
        "scope": scope,
        "measured": True,
        "accuracy": acc["accuracy"],
        "confidentErrors": acc["confidentErrors"],
        "detection": {
            "caught": len(twin_caught),
            "total": len(FAULTS),
            "matrix": [row for d in per_fault for row in d["matrix"]],
        },
        "tests": {"passed": twin.passed, "total": len(twin.items)},
        "onoff": [{"name": n, "value": v} for n, v in checks] + list(onoff),
        "scenarios": twin.scenarios,
        "models": list(models),
        "heatmap": acc["heatmap"],
        "series": None,
    }


def _model_run(path: str) -> ModelRun:
    """--model-run JSON: {model, records: JSON 줄 경로, predictions: {docKey: ProfileDoc 경로} | 없음}."""
    spec = json.loads(Path(path).read_text(encoding="utf-8"))
    lines = Path(spec["records"]).read_text(encoding="utf-8").splitlines()
    preds = spec.get("predictions")
    docs = (
        None
        if preds is None
        else {k: json.loads(Path(p).read_text(encoding="utf-8")) for k, p in preds.items()}
    )
    return ModelRun(spec["model"], [json.loads(x) for x in lines if x.strip()], docs)


def main(argv: Sequence[str] | None = None, *, tbl=None) -> int:
    ap = argparse.ArgumentParser(prog="poe measure", description=__doc__)
    ap.add_argument("--gold", type=Path, default=Path("data/gold.csv"))
    ap.add_argument("--split", choices=("dev", "sealed"), default="dev")
    ap.add_argument(
        "--profile", type=Path, default=dry_run.PROFILE, help="가상 시험 · 고장 탐지할 ProfileDoc"
    )
    ap.add_argument("--predictions", action="append", default=[], metavar="DOCKEY=PATH")
    ap.add_argument(
        "--model-run", action="append", default=[], metavar="PATH", help="모델 비교 한 줄 (JSON)"
    )
    ap.add_argument(
        "--manual", metavar="DOCKEY=PDF", help="실제 Bedrock 켬/끔 · 모델 비교 (AWS 자격 증명 필요)"
    )
    ap.add_argument("--scope", default="all")
    ap.add_argument("--write", action="store_true", help="autobridge_tests에 씀")
    args = ap.parse_args(argv)
    gold, predict = args.gold, load_predictions(args.predictions) if args.predictions else None
    if not gold.is_file():  # 정답표 전: fixture 정답표 (--manual이 없으면 dry-run 결과로)
        gold = FIXTURE_GOLD
        if not args.manual:
            predict = predict or dry_run.predict_dry_run
    try:
        runs = [_model_run(p) for p in args.model_run]
        pricing = json.loads(PRICING.read_text(encoding="utf-8")) if runs or args.manual else {}
        models, onoff, predicted, doc_keys = (
            model_scores(gold, args.split, runs, pricing),
            [],
            None,
            None,
        )
        if args.manual:  # 주 지표도 실제 Bedrock 전부 켬 결과로 (파이프라인 · --predictions 없이)
            from autobridge_ai.evaluation.onoff import measure_bedrock

            doc_key, _, pdf = args.manual.partition("=")
            onoff, compared, predicted = measure_bedrock(
                Path(pdf), doc_key, gold, args.split, pricing
            )
            models, doc_keys = compared + models, [doc_key]
        profile = json.loads(args.profile.read_text(encoding="utf-8"))
        summary = measure(
            profile,
            gold=gold,
            split=args.split,
            predict=predict or predict_with_pipeline,
            predicted=predicted,
            doc_keys=doc_keys,
            models=models,
            onoff=onoff,
            scope=args.scope,
        )
    except (NotImplementedError, ValueError, OSError, KeyError) as e:
        print(f"오류: {e}", file=sys.stderr)
        return 2
    print(json.dumps(summary, ensure_ascii=False))
    if args.write:
        put_summary(summary, tbl=tbl)
    return 0


if __name__ == "__main__":
    sys.exit(main())
