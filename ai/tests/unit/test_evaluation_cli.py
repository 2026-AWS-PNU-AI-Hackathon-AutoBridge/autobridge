"""poe eval · 기준선 비교 · 재채점 (AWS 없음 — GIMAC 40줄 fixture와 그 정답표)."""

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from autobridge_ai.evaluation.__main__ import main
from autobridge_ai.evaluation.baseline import compare, gold_sha256

ROOT = Path(__file__).parents[2]
GOLD = ROOT / "tests/fixtures/gold_gimac1000.csv"
PROFILE = json.loads((ROOT / "tests/fixtures/profile_gimac1000.json").read_text(encoding="utf-8"))


def test_regression_fails_after_retry_and_write_baseline(tmp_path, capsys):
    base = tmp_path / "baseline.json"
    common = ["--gold", str(GOLD), "--split", "dev", "--baseline", str(base)]
    good = lambda keys: {"gimac1000": PROFILE}  # noqa: E731
    calls = []

    def worse(keys):
        calls.append(keys)
        p = copy.deepcopy(PROFILE)
        p["points"][0]["source"]["type"] = "int16"  # 확신 오답 +1, 칸 정확도 −0.71%p
        return {"gimac1000": p}

    assert main([*common, "--write-baseline"], predict=good) == 0
    assert main([*common, "--retry", "1"], predict=worse) == 1 and len(calls) == 2
    assert "확신 오답 0 → 1건" in capsys.readouterr().out
    assert main([*common, "--max-confident-wrong-increase", "1"], predict=worse) == 0


def test_doc_lines_option_counts_fabricated_rows(tmp_path, capsys):
    p = copy.deepcopy(PROFILE)
    p["points"][0]["evidence"]["page"] = 99  # 문서에 없는 줄 (정답 줄 volt_avg는 짝 없음)
    (pred := tmp_path / "p.json").write_text(json.dumps(p), encoding="utf-8")
    pairs = [[pt["evidence"]["page"], pt["evidence"]["row"]] for pt in PROFILE["points"]]
    (lines := tmp_path / "lines.json").write_text(json.dumps(pairs), encoding="utf-8")
    common = ["--gold", str(GOLD), "--baseline", str(tmp_path / "b.json"), "--write-baseline"]
    assert main([*common, "--predictions", f"gimac1000={pred}"]) == 0
    assert json.loads(capsys.readouterr().out.splitlines()[0])["fabricatedRows"] is None
    assert (
        main([*common, "--predictions", f"gimac1000={pred}", "--doc-lines", f"gimac1000={lines}"])
        == 0
    )
    m = json.loads(capsys.readouterr().out.splitlines()[0])
    assert m["fabricatedRows"] == 1 and m["missingRows"] == 1


def test_eval_input_errors(tmp_path):
    assert main(["--gold", str(tmp_path / "none.csv")]) == 2
    base = tmp_path / "b.json"
    assert main(["--gold", str(GOLD), "--baseline", str(base), "--predictions", "nope"]) == 2
    assert main(["--gold", str(GOLD), "--baseline", str(base)]) == 2  # 파이프라인 연결 전
    other = tmp_path / "g.csv"
    other.write_text(
        GOLD.read_text(encoding="utf-8") + "1,1,4,1,int16,1,A,x,x,d,9,9,dev\n", encoding="utf-8"
    )
    main(["--gold", str(GOLD), "--baseline", str(base), "--write-baseline"], predict=lambda k: {})
    assert main(["--gold", str(other), "--baseline", str(base)], predict=lambda k: {}) == 2


@pytest.mark.parametrize(("now", "regressed"), [(0.98, False), (0.9799, True)])
def test_drop_equal_to_max_drop_passes_and_larger_fails(now, regressed):
    """기준선 1.0 · 허용 2%p — 0.98은 정확히 2%p 하락이라 통과, 0.9799는 실패."""
    base: dict[str, Any] = {"goldSha256": gold_sha256(GOLD), "split": "dev"}
    base["metrics"] = {"fieldAccuracy": 1.0, "confidentWrong": 0}
    metrics = {"fieldAccuracy": now, "confidentWrong": 0}
    assert bool(compare(base, GOLD, "dev", metrics, 2.0, 0)) is regressed
