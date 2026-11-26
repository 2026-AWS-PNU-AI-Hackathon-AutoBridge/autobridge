"""채점 — 줄 맞추기 · 정규화 · 지표 (순수 함수, AWS 없음)."""

import pytest

from autobridge_ai.evaluation.score import FIELDS, Row, same, score

ONES = dict.fromkeys(FIELDS, "1")


def _row(page, line, values=ONES, confidence=None):
    return Row(("d", page, line), values, confidence)


def test_unmatched_gold_row_counts_all_seven_fields_wrong():
    s = score([_row(1, 1), _row(1, 2)], [_row(1, 1, confidence="high")])
    assert s.missing == 1 and s.per_row == [7, 0]
    assert s.metrics()["fieldAccuracy"] == 0.5 and s.metrics()["rowExactRate"] == 0.5
    assert s.confident_wrong == 0  # 짝이 없으면 확신 오답이 아니라 짝 없는 줄로 셈


def test_fabricated_rows_are_counted_separately_from_accuracy():
    pred = [
        _row(1, 1, confidence="high"),
        _row(1, 1, dict.fromkeys(FIELDS, "2"), "high"),  # 같은 줄 두 번째
        _row(1, 5, confidence="high"),  # 정답표 밖이지만 문서에 있는 줄
        _row(9, 9, confidence="high"),  # 문서에 없는 줄
    ]
    m = score([_row(1, 1)], pred, doc_lines=[("d", 1, 1), ("d", 1, 5)]).metrics()
    assert m["fabricatedRows"] == 1 and m["duplicateRows"] == 1
    assert m["fieldAccuracy"] == 1.0 and m["confidentWrong"] == 0


def test_fabricated_is_unknown_without_document_lines():
    m = score([_row(1, 1)], [_row(1, 1), _row(1, 5)]).metrics()
    assert m["fabricatedRows"] is None and m["fieldAccuracy"] == 1.0


def test_skipped_rows_are_neither_scored_nor_fabricated():
    m = score([_row(1, 1)], [_row(1, 1), _row(1, 2)], skip=[("d", 1, 2)], doc_lines=[]).metrics()
    assert m["fabricatedRows"] == 0 and m["rows"] == 1 and m["fieldAccuracy"] == 1.0


def test_confident_wrong_yellow_and_ci():
    gold = [_row(1, i) for i in range(10)]
    bad = ONES | {"address": "2"}
    pred = [_row(1, 0, bad, "high"), _row(1, 1, bad, "review"), _row(1, 2, confidence="review")]
    pred += [_row(1, i, confidence="high") for i in range(3, 10)]
    m = score(gold, pred).metrics()
    assert m["confidentWrong"] == 1 and m["yellowRate"] == 0.2 and m["yellowHitRate"] == 0.5
    assert m["fieldAccuracy"] == round(68 / 70, 4) and m["rowExactRate"] == 0.8
    assert m["perField"]["address"] == 0.8 and m["perField"]["unit"] == 1.0
    lo, hi = m["fieldAccuracyCi95"]
    assert lo <= m["fieldAccuracy"] <= hi and lo < 1.0
    assert score(gold, pred).metrics()["fieldAccuracyCi95"] == [lo, hi]  # 씨앗 고정


@pytest.mark.parametrize(
    ("name", "gold", "pred", "ok"),
    [
        ("type", "INT16U", "uint16", True),
        ("type", "Float 32", "float32", True),
        ("unit", " kw", "kW", True),
        ("scale", "1e-3", 0.001, True),
        ("scale", "0.01", 0.001, False),
        ("address", "0x10", 16, True),
        ("address", "010", 10, True),
        ("fc", "04", 4, True),
        ("fc", "4", None, False),
        ("count", "two", 2, False),
        ("pointId", "volt_avg", "volt_a", False),
    ],
)
def test_normalization(name, gold, pred, ok):
    assert same(name, gold, pred) is ok
