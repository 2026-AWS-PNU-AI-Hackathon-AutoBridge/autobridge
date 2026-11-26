"""여러 매뉴얼 정답표 채점(evaluation.manual_gold) · `python -m autobridge_ai.evaluation --gold-dir`."""

import json

from autobridge_ai.evaluation.__main__ import main
from autobridge_ai.evaluation.manual_gold import GoldPoint, read_manual_gold, score_profile

HEAD = "pointId,fc,address,type,wordOrder,scale,unit,page,where\n"


def point(pid, address, *, fc=4, type_="int32", order="CDAB", expr="raw * 0.1", confidence="high", kind="recommended"):  # fmt: skip
    return {
        "pointId": pid, "kind": kind, "confidence": confidence,
        "source": {"fc": fc, "register": 300001 + address, "address": address, "count": 2, "type": type_, "wordOrder": order},
        "transform": {"expr": expr, "inputs": {"giga": {"fc": 4, "address": 0, "type": "uint16"}}},
    }  # fmt: skip


def test_gold_files_are_well_formed():
    """정답표마다 10~20개 표준 포인트, 사전에 있는 이름 · 알려진 자료형 · 워드 순서 · fc만."""
    from autobridge_ai.core.dictionary import get_dictionary
    from autobridge_ai.core.notation import TYPE_WORDS
    from autobridge_ai.evaluation.manuals import GOLD_DIR

    files = sorted(GOLD_DIR.glob("*.csv"))
    assert len(files) == 8
    for f in files:
        gold = read_manual_gold(f)
        assert 10 <= len({g.point_id for g in gold}) <= 20, f.name
        for g in gold:
            assert g.point_id in get_dictionary().points and g.type in TYPE_WORDS, (f.name, g)
            assert g.fcs <= {3, 4} and g.word_order in (None, "ABCD", "CDAB"), (f.name, g)
            assert (g.word_order is None) == (TYPE_WORDS[g.type] == 1), (f.name, g)


def test_read_gold_alternatives_and_fc_sets(tmp_path):
    (path := tmp_path / "doc.csv").write_text(
        HEAD + "volt_a,3|4,0,int32,CDAB,0.1,V,8,Table\nvolt_a,3,4098,uint32,ABCD,1,Volt,2,M2M\npf_total,3|4,53,int16,-,0.001,,8,x\n",
        encoding="utf-8",
    )  # fmt: skip
    gold = read_manual_gold(path)
    assert gold[0] == GoldPoint("volt_a", frozenset({3, 4}), 0, "int32", "CDAB", 0.1, 8)
    assert gold[2].word_order is None  # 1칸은 순서 없음


def test_score_profile_counts_fields_and_confident_wrong():
    gold = [
        GoldPoint("volt_a", frozenset({3, 4}), 0, "int32", "CDAB", 0.1, 8),
        GoldPoint("volt_a", frozenset({3}), 4098, "uint32", "ABCD", 1.0, 2),  # 대체 정답
        GoldPoint("curr_a", frozenset({3, 4}), 12, "int32", "CDAB", 0.001, 8),
        GoldPoint("freq", frozenset({3, 4}), 55, "int16", None, 0.1, 8),
    ]
    profile = {
        "points": [
            point(
                "volt_a", 4098, fc=3, type_="uint32", order="ABCD", expr="raw"
            ),  # 대체 정답과 모두 맞음
            point("curr_a", 12, expr="raw * 0.1"),  # 배율 틀림 · 초록 → 확신 오답
            point(
                "curr_avg", 55, confidence="high"
            ),  # 다른 정답 포인트(freq)의 주소를 초록으로 가져감
        ]
    }
    got = score_profile(gold, profile)
    assert (got["points"], got["exact"], got["missing"]) == (3, 1, 1)
    assert got["fieldAccuracy"] == round((5 + 4 + 0) / 15, 4)
    assert got["confidentWrong"] == 2 and got["mislabeled"] == ["curr_avg"]
    assert got["details"]["curr_a"] == {"found": True, "confidence": "high", "scale": False}
    profile["points"][1]["confidence"] = "review"  # 노랑이면 틀려도 확신 오답이 아님
    assert score_profile(gold, profile)["confidentWrong"] == 1


def test_cli_gold_dir(tmp_path, capsys):
    (tmp_path / "doc.csv").write_text(
        HEAD + "curr_a,3|4,12,int32,CDAB,0.001,A,8,x\n", encoding="utf-8"
    )
    (pred := tmp_path / "p.json").write_text(json.dumps({"points": [point("curr_a", 12, expr="raw * 0.001")]}))  # fmt: skip
    assert main(["--gold-dir", str(tmp_path), "--predictions", f"doc={pred}"]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["doc"]["fieldAccuracy"] == 1.0 and out["total"] == {"points": 1, "fieldAccuracy": 1.0, "confidentWrong": 0}  # fmt: skip
    assert main(["--gold-dir", str(tmp_path), "--predictions", f"none={pred}"]) == 2
