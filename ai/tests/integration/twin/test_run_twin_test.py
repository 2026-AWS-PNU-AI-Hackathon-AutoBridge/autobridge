"""run_twin_test — 실제 소켓 가상 미터로 정상 24/24 · 최소 어댑터."""

import json
from pathlib import Path

import pytest

from autobridge_ai.twin.adapter import ReadError, decode, evaluate, read_points
from autobridge_ai.twin.meter_model import MeterModel
from autobridge_ai.twin.run_twin_test import CORE_POINTS, run_twin_test
from autobridge_ai.twin.scenarios import SCENARIOS, Scenario

PROFILE = json.loads((Path(__file__).parents[2] / "fixtures/profile_gimac1000.json").read_bytes())
CORE = {**PROFILE, "points": [p for p in PROFILE["points"] if p["pointId"] in CORE_POINTS]}


def test_normal_24_of_24():
    result = run_twin_test(PROFILE)
    assert (result.passed, len(result.items), result.summary) == (24, 24, "24항목 통과")
    assert [s["result"] for s in result.scenarios] == ["pass"] * 4 + ["site_check", "pass"]
    assert result.caught == {"range": False, "truth": False, "physics": False}
    assert result.ok and result.for_agent()["failed"] == []


def test_agent_report_has_kind_and_read_only():
    points = [dict(CORE["points"][0], range=[0, 100]), *CORE["points"][1:]]
    report = run_twin_test({**CORE, "points": points}).for_agent()
    assert (report["summary"], report["passed"], report["total"]) == ("24항목 중 6 실패", 18, 24)
    keys = ("kind", "pointId", "read", "scenario")
    assert {(tuple(sorted(f)), f["kind"]) for f in report["failed"]} == {(keys, "range")}
    with pytest.raises(ValueError):  # 핵심 값이 하나도 없으면 시험할 수 없음
        run_twin_test({**PROFILE, "points": [p for p in PROFILE["points"] if p["pointId"] not in CORE_POINTS][:1]})  # fmt: skip
    some = run_twin_test(
        {**CORE, "points": CORE["points"][:2]}
    )  # 매뉴얼에 없는 핵심 값은 빼고 시험
    assert {i.point_id for i in some.items} == {p["pointId"] for p in CORE["points"][:2]}


def test_reads_only_core_points(monkeypatch):
    """실제 매뉴얼 프로파일(332포인트)을 라운드마다 다 읽으면 통신 지연만 50초 — 핵심 값 4개만 읽음."""
    from autobridge_ai.twin import run_twin_test as module

    seen: list[set[str]] = []
    real = module.read_points
    monkeypatch.setattr(module, "read_points", lambda read, prof: seen.append({p["pointId"] for p in prof["points"]}) or real(read, prof))  # fmt: skip
    assert run_twin_test(PROFILE, scenarios=SCENARIOS[:1], rounds=1).ok
    assert seen == [set(CORE_POINTS)] and len(PROFILE["points"]) > len(CORE_POINTS)


def test_probe_failure_reaches_agent_without_expected_code():
    nop = SCENARIOS[3].prepare
    bad = [Scenario(n, "", nop, probe=(4, a, 3)) for n, a in (("values", 0), ("code", 600))]
    result = run_twin_test(PROFILE, scenarios=bad, rounds=1)
    report = result.for_agent()
    assert not result.ok and report["summary"] == "8항목 통과 · 오류 응답 확인 2 실패"
    assert report["failed"] == [  # 받은 코드만 (기대한 코드 3은 없음)
        {"scenario": "values", "pointId": "probe", "kind": "comm", "read": None},
        {"scenario": "code", "pointId": "probe", "kind": "comm", "read": 2},
    ]


def test_decode_and_evaluate():
    assert decode([0xE666, 0x435C], "float32", "CDAB") == pytest.approx(220.9, rel=1e-6)
    assert decode([0x435C, 0xE666], "uint32") == 0x435CE666
    assert evaluate("(raw + giga * 1e9) * 0.001", raw=5.0, giga=2) == pytest.approx(2e6 + 0.005)
    with pytest.raises(ValueError):
        evaluate("__import__('os')", raw=1.0)


def test_read_blocks_split_by_fc_without_rereading_points():
    calls = []

    def read(fc, address, count):
        calls.append((fc, address, count))
        return {3: [0x4040, 0], 4: [0x4080, 0]}[fc]  # 3.0 · 4.0

    volt = PROFILE["points"][0]
    hold = {**volt, "pointId": "hold", "source": {**volt["source"], "fc": 3}}
    reads = read_points(read, {**PROFILE, "readBlocks": [[0, 2]], "points": [volt, hold]})
    assert calls == [(3, 0, 2), (4, 0, 2)] and [r.value for r in reads.values()] == [4.0, 3.0]


def test_read_points_retries_giga_and_falls_back_from_rejected_block():
    model = MeterModel(ex_model=False, giga=2, energy_wh=999_999_000.0, energy_tick_wh=3_000.0)
    calls = []

    def read(fc, address, count):
        calls.append((address, count))
        words = model.read(fc, address, count)
        if isinstance(words, int):
            raise ReadError(words)
        return words

    profile = {**CORE, "readBlocks": [[0, 60], [520, 16]]}  # 첫 묶음에 EX 전용 칸 → 거절
    reads = read_points(read, profile)
    assert reads["volt_avg"].value == pytest.approx(220.9, rel=1e-6)
    energy = reads["energy_active_import"]
    assert energy.value == pytest.approx(model.truth()["energy_active_import"], rel=1e-9)
    assert calls.count((530, 1)) == 4  # 카운터 → 전력량 → 카운터, 넘어가서 한 번 더
    assert read_points(lambda *_: (_ for _ in ()).throw(ReadError()), PROFILE)["curr_avg"].error
