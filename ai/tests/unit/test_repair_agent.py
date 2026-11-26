"""수리 Agent — 가짜 모델(정해진 도구 호출 순서)로 고장 2종 자동 수리 · 재시험 1번 · 정답 숨김."""

import pytest

from autobridge_ai.agents import repair_agent
from autobridge_ai.agents.repair_agent import run_attempt
from autobridge_ai.twin.faults import inject
from autobridge_ai.twin.run_twin_test import Item, TwinTestResult


@pytest.mark.parametrize("fault", ["word_swap", "giga_missing"])
def test_two_faults_repaired(gimac_profile, repair_pages, fake_model, fix_turns, fault):
    """고장 2종 자동 수리 — 실제 가상 미터로 재시험해 시나리오 6종을 모두 통과."""
    records: list[dict] = []
    turns = fix_turns[fault]
    broken = inject(gimac_profile, fault)
    model = fake_model(turns)
    r = run_attempt(broken, 1, repair_pages.get, model=model, record=records.append)
    assert r.passed and r.retest == {"passed": 24, "total": 24}
    assert r.stop == "done"
    fixed = {p["pointId"]: p for p in r.profile["points"]}
    assert fixed["volt_avg"]["source"] == gimac_profile["points"][0]["source"]
    assert fixed["energy_active_import"]["transform"]["expr"] == "(raw + giga * 1e9) * 0.001"
    tools = [s["tool"] for s in r.spans]
    assert tools == ["run_twin_test", *(c[0][0] for c in turns)]
    assert records == r.spans and [s["seq"] for s in records] == list(range(1, len(tools) + 1))
    assert records[0]["result"] == "fail" and records[-1]["result"] == "pass"
    patched = next(s for s in records if s["patch"])
    assert patched["evidence"]["page"] == turns[1][0][1]["page"]
    # 정답 값은 Agent에게 가지 않음 — 받은 글에 참값(가상 미터 기본 전압 220.9) · 기대값 칸이 없음
    assert not any("220.9" in m or "expected" in m for m in model.prompts)
    assert r.patch and r.changes


def _failing(_profile) -> TwinTestResult:
    return TwinTestResult(items=[Item("normal", "volt_avg", "range", -2.7e23)])


def test_retest_only_after_patch_and_once(gimac_profile, repair_pages, fake_model, fix_turns):
    turns = [[("run_twin_test", {})], *fix_turns["word_swap"], [("lookup_profile", {})]]
    calls: list[dict] = []

    def fake_test(profile):
        calls.append(profile)
        return _failing(profile)

    broken = inject(gimac_profile, "word_swap")
    r = run_attempt(broken, 1, repair_pages.get, model=fake_model(turns), run_test=fake_test)
    assert len(calls) == 2  # 처음 1번 + patch 뒤 1번
    assert r.spans[1]["summary"].startswith("run_twin_test는 patch 뒤 1번만")
    assert [s["tool"] for s in r.spans][-1] == "run_twin_test"  # 재시험 뒤 멈춤
    assert not r.passed and r.retest == {"passed": 0, "total": 1}


def test_attempt_limit_and_no_fault(gimac_profile, repair_pages, fake_model):
    with pytest.raises(ValueError, match="3회"):
        run_attempt(gimac_profile, 4, repair_pages.get, model=fake_model([]))
    ok = TwinTestResult(items=[Item("normal", "volt_avg")])
    r = run_attempt(gimac_profile, 1, repair_pages.get, model=fake_model([]), run_test=lambda _: ok)
    assert r.passed and r.stop == "no_fault" and r.spans[0]["result"] == "pass"


def test_build_model_reads_models_yaml(clean_env):
    model = repair_agent.build_model()
    assert model.get_config()["model_id"] == "global.anthropic.claude-sonnet-5-5"
    assert model.get_config()["max_tokens"] == 4096


def test_giga_left_is_not_success(gimac_profile, repair_pages, fake_model, fix_turns):
    """재시험 24/24여도 규칙 검사에 Giga 합산 누락이 남으면 실패 (1개만 복구). 다음 시도도 no_fault가 아님."""
    read, (patch,), *rest = fix_turns["giga_missing"]
    one = [read, [("patch_profile", patch[1] | {"point_ids": ["energy_active_import"]})], *rest]
    r = run_attempt(
        inject(gimac_profile, "giga_missing"), 1, repair_pages.get, model=fake_model(one)
    )
    assert r.retest == {"passed": 24, "total": 24} and not r.passed and r.stop == "done"
    nxt = {"history": r.changes, "initial": r.last_test}
    r2 = run_attempt(r.profile, 2, repair_pages.get, model=fake_model([]), **nxt)
    assert r2.stop == "done" and not r2.passed and "Giga 합산 누락 4" in r2.failure
    four = [[("patch_profile", patch[1] | {"point_ids": patch[1]["point_ids"][1:]})], *rest]
    r3 = run_attempt(r.profile, 2, repair_pages.get, model=fake_model(four), **nxt)
    assert r3.passed and r3.retest == {"passed": 24, "total": 24}  # 5개 모두 복구 → 성공
