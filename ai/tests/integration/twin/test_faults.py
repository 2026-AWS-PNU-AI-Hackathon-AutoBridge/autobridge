"""고장 5종 — 사본에 넣은 고장을 run_twin_test가 모두 실패로 잡는지 (실제 소켓)."""

import json
from pathlib import Path

import pytest

from autobridge_ai.twin.faults import FAULTS, inject, run_fault_matrix
from autobridge_ai.twin.run_twin_test import CORE_POINTS, run_twin_test

PROFILE = json.loads((Path(__file__).parents[2] / "fixtures/profile_gimac1000.json").read_bytes())


def test_five_faults_all_caught():
    detection = run_fault_matrix(PROFILE)
    assert (detection["caught"], detection["total"]) == (5, 5)
    rows = {row["fault"]: row for row in detection["matrix"]}
    assert (
        set(rows)
        == set(FAULTS)
        == {"word_swap", "address_shift", "scale", "giga_missing", "type_mismatch"}
    )
    assert all(row["range"] or row["truth"] for row in rows.values())
    assert rows["word_swap"]["range"] and rows["type_mismatch"]["range"]
    assert rows["giga_missing"] == {
        "fault": "giga_missing",
        "range": False,
        "truth": True,
        "physics": False,
    }


def test_agent_sees_kind_and_read_only():
    report = run_twin_test(inject(PROFILE, "giga_missing")).for_agent()
    assert report["summary"] == "24항목 중 1 실패"
    (failed,) = report["failed"]
    assert set(failed) == {"scenario", "pointId", "kind", "read"}
    assert (failed["scenario"], failed["pointId"], failed["kind"]) == (
        "old_meter",
        "energy_active_import",
        "truth",
    )


def test_inject_keeps_original_and_rejects_noop():
    broken = inject(PROFILE, "word_swap")
    assert broken["points"][0]["source"]["wordOrder"] == "CDAB"
    assert PROFILE["points"][0]["source"]["wordOrder"] == "ABCD"
    no_giga = {**PROFILE, "points": PROFILE["points"][:1]}
    with pytest.raises(ValueError):
        inject(no_giga, "giga_missing")


def test_expr_faults_ignore_spacing_and_number_notation():
    exprs = {
        "power_active_total": "raw*0.001",
        "energy_active_import": "(raw+giga*1000000000)*0.001",
    }
    points = [
        dict(p, transform={**p["transform"], "expr": exprs.get(p["pointId"], "raw")})
        for p in PROFILE["points"]
        if p["pointId"] in CORE_POINTS
    ]
    variant = {**PROFILE, "points": points}
    assert run_twin_test(variant).ok
    scaled = [p["transform"]["expr"] for p in inject(variant, "scale")["points"]]
    no_giga = [p["transform"]["expr"] for p in inject(variant, "giga_missing")["points"]]
    assert scaled == ["raw", "raw", "raw", "raw + giga * 1000000000"]
    assert no_giga == ["raw", "raw", "raw*0.001", "raw * 0.001"]  # 안 바뀐 식은 그대로
    detection = run_fault_matrix(variant, ["scale", "giga_missing"])
    assert (detection["caught"], detection["total"]) == (2, 2)
    energy = {p["pointId"]: p for p in inject(PROFILE, "scale")["points"]}["energy_active_import"]
    assert energy["transform"]["expr"] == "raw + giga * 1000000000.0"
