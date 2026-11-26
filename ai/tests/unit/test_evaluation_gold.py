"""채점 입력 — 정답표 CSV · ProfileDoc 포인트 · 문서 줄 목록 (GIMAC 40줄 fixture와 그 정답표)."""

import copy
import json
from pathlib import Path

import pytest

from autobridge_ai.evaluation.gold import read_doc_lines, read_gold, rows_from_profile
from autobridge_ai.evaluation.score import score

FIX = Path(__file__).parents[2] / "tests/fixtures"
GOLD = FIX / "gold_gimac1000.csv"
PROFILE = json.loads((FIX / "profile_gimac1000.json").read_text(encoding="utf-8"))
ALL_KEYS = [g.key for g in read_gold(GOLD)]


def _score(profile=PROFILE, **kw):
    pred = rows_from_profile("gimac1000", profile)
    return score(read_gold(GOLD, "dev"), pred, skip=ALL_KEYS, **kw).metrics()


def test_fixture_dev_split_scores_perfect_with_normalization():
    m = _score(doc_lines=ALL_KEYS)
    assert m["rows"] == 20 and m["fieldAccuracy"] == 1.0 and m["rowExactRate"] == 1.0
    assert m["confidentWrong"] == 0 and m["missingRows"] == 0 and m["fabricatedRows"] == 0
    # dev 20줄 중 노랑 3줄 (EX 전용은 지원 조건으로)
    assert m["yellowRate"] == 0.15 and m["yellowHitRate"] == 0.0


def test_sealed_rows_are_not_scored():
    assert len(read_gold(GOLD, "dev")) == 20 and len(ALL_KEYS) == 40
    assert _score()["rows"] == 20 and _score()["fabricatedRows"] is None
    assert _score(doc_lines=[])["fabricatedRows"] == 0  # 봉인 줄 결과는 생성으로도 안 셈


def test_profile_errors_are_scored():
    p = copy.deepcopy(PROFILE)
    p["points"][0]["source"]["address"] = 1  # volt_avg (dev · high) 번호 틀림
    p["points"][16]["unit"] = "Wh"  # energy_active_import (dev · review) 단위 틀림
    m = _score(p)
    assert m["confidentWrong"] == 1 and m["yellowHitRate"] == 0.3333
    assert m["fieldAccuracy"] == round(138 / 140, 4) and m["rowExactRate"] == 0.9


def test_scale_from_expr_and_rows_without_evidence_line():
    p = {"points": [{"pointId": "x", "transform": {"expr": "(raw + giga * 1e9) * 0.001"},
                     "evidence": {"page": 1, "row": 3}, "source": {}},
                    {"pointId": "y", "transform": {"expr": "raw"}, "evidence": {"page": 1, "row": None}}]}  # fmt: skip
    rows = rows_from_profile("d", p)
    assert len(rows) == 1 and rows[0].values["scale"] == pytest.approx(0.001)


def test_read_doc_lines(tmp_path):
    path = tmp_path / "lines.json"
    path.write_text("[[1, 20], [5, 52]]", encoding="utf-8")
    assert read_doc_lines("d", path) == [("d", 1, 20), ("d", 5, 52)]


def test_read_gold_rejects_missing_columns_and_bad_split(tmp_path):
    bad = tmp_path / "g.csv"
    bad.write_text("register,address\n1,0\n", encoding="utf-8")
    with pytest.raises(ValueError, match="열"):
        read_gold(bad)
    bad.write_text(
        GOLD.read_text(encoding="utf-8").replace(",dev\n", ",test\n", 1), encoding="utf-8"
    )
    with pytest.raises(ValueError, match="split"):
        read_gold(bad)
