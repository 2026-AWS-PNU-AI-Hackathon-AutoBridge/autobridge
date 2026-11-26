"""수리 상한은 코드가 셈 — 도구 8번 · 토큰 4만 · 120초 · 수리 3회, 모델 오류."""

import time
from types import SimpleNamespace
from typing import cast

import pytest
from strands.hooks import BeforeModelCallEvent

from autobridge_ai.agents import repair_agent
from autobridge_ai.agents.repair_agent import repair, run_attempt
from autobridge_ai.agents.tools.repair_tools import RepairSession
from autobridge_ai.twin.faults import inject
from autobridge_ai.twin.run_twin_test import Item, TwinTestResult

SWAP = "41022 1021 2 Ethernet Module Swap 여부"
VOLT_ROW = "30001 0 4 평균 전압 0 ~ 999.9k V F004 R O"
PATCH = ("patch_profile", {"point_ids": ["*"], "name": "wordOrder", "value": "ABCD", "page": 6,
                           "text": SWAP, "reason": "SWAP 설정"})  # fmt: skip


def _failing(_profile) -> TwinTestResult:
    return TwinTestResult(items=[Item("normal", "volt_avg", "range", -2.7e23)])


def test_tool_limit_counted_by_code(gimac_profile, repair_pages, fake_model):
    turns = [[("lookup_profile", {})] for _ in range(12)]
    r = run_attempt(gimac_profile, 1, repair_pages.get, model=fake_model(turns), run_test=_failing)
    assert r.stop == "limit_tools" and not r.passed
    assert len(r.spans) == 1 + repair_agent.MAX_TOOL_CALLS


def test_token_limit(gimac_profile, repair_pages, fake_model):
    """호출마다 1.5만 — 3만 쓴 뒤 다음 호출(입력 1.5만+ · 최대 출력 4096)은 4만을 넘으므로 막고 3만에서 멈춤."""
    turns = [[("lookup_profile", {})] for _ in range(5)]
    model = fake_model(turns, tokens=15_000)
    r = run_attempt(gimac_profile, 1, repair_pages.get, model=model, run_test=_failing)
    assert r.stop == "limit_tokens" and len(model.prompts) == 2 and r.tokens == 30_000


@pytest.mark.parametrize(("projected", "allowed"), [(15_904, True), (15_905, False)])
def test_token_budget_boundary(projected, allowed):
    """쓴 2만 + 다음 입력 + 최대 출력 4096 = 정확히 4만이면 호출, 4만 1이면 limit_tokens."""
    usage = {"inputTokens": 100, "outputTokens": 0, "totalTokens": 100}
    agent = SimpleNamespace(
        event_loop_metrics=SimpleNamespace(accumulated_usage={"totalTokens": 20_000}),
        model=SimpleNamespace(get_config=lambda: {"max_tokens": 4096}),
        messages=[{"role": "user", "content": []}, {"role": "assistant", "content": [], "metadata": {"usage": usage}}],
    )  # fmt: skip
    event = SimpleNamespace(agent=agent, projected_input_tokens=projected, cancel=False)
    hooks = repair_agent.RepairHooks(None, {}, lambda _: None, "", time.monotonic())
    hooks.before_model(cast(BeforeModelCallEvent, event))  # 훅이 읽는 칸만 있는 가짜
    assert (event.cancel is False) is allowed and hooks.stop == (
        "done" if allowed else "limit_tokens"
    )


def test_tokens_do_not_block_retest_after_patch(gimac_profile, repair_pages, fake_model):
    """예산 안에서 시작한 호출(5천 쓴 뒤 3만)의 응답에 든 patch · 재시험은 실행 — 합계 3.5만."""
    turns = [[("read_manual_page", {"page": 6})], [PATCH, ("run_twin_test", {})]]
    ok = TwinTestResult(items=[Item("normal", "volt_avg")])
    run, calls = _calls((_failing(None), 0), (ok, 0))
    model = fake_model(turns, tokens=[5_000, 30_000])
    r = run_attempt(inject(gimac_profile, "word_swap"), 1, repair_pages.get, model=model, run_test=run)  # fmt: skip
    assert r.passed and r.stop == "done" and len(calls) == 2 and r.tokens == 35_000 <= repair_agent.MAX_TOKENS  # fmt: skip
    assert [s["tool"] for s in r.spans][-2:] == ["patch_profile", "run_twin_test"]


def test_late_no_fault_not_success_even_with_inherited_patch(gimac_profile, repair_pages, fake_model, monkeypatch):  # fmt: skip
    """이어받을 patch가 있어도 기한을 넘긴 첫 시험의 통과는 성공이 아님 → 다음 시도가 기한 안에서 확인."""
    monkeypatch.setattr(repair_agent, "MAX_SECONDS", 0.3)
    turns = [[("read_manual_page", {"page": 6})], [PATCH]]
    ok = TwinTestResult(items=[Item("normal", "volt_avg")])
    run, _ = _calls((_failing(None), 0), (ok, 0.4), (ok, 0))
    r = repair(inject(gimac_profile, "word_swap"), repair_pages.get, model=fake_model(turns), run_test=run)  # fmt: skip
    assert [a.stop for a in r] == ["done", "limit_time", "no_fault"]
    assert not r[1].passed and r[1].patch is None and r[1].retest is None
    assert r[2].passed and r[2].patch == r[0].patch and r[2].retest == {"passed": 1, "total": 1}


def test_time_limit(gimac_profile, repair_pages, fake_model, monkeypatch):
    monkeypatch.setattr(repair_agent, "MAX_SECONDS", 0.0)
    r = run_attempt(gimac_profile, 1, repair_pages.get, model=fake_model([]), run_test=_failing)
    assert r.stop == "limit_time" and len(r.spans) == 1


def test_repair_stops_after_three_attempts(gimac_profile, repair_pages, fake_model):
    r = repair(gimac_profile, repair_pages.get, model=fake_model([]), run_test=_failing)
    assert [a.attempt for a in r] == [1, 2, 3] and not any(a.passed for a in r)


def test_model_error_ends_attempt(gimac_profile, repair_pages, fake_model):
    class Broken(fake_model):
        async def stream(self, *a, **k):
            raise RuntimeError("bedrock down")
            yield

    r = run_attempt(gimac_profile, 1, repair_pages.get, model=Broken([]), run_test=_failing)
    assert r.stop == "error" and not r.passed


@pytest.mark.parametrize("first_ok", [True, False])
def test_first_test_counts_toward_time_limit(gimac_profile, repair_pages, fake_model, monkeypatch, first_ok):  # fmt: skip
    """첫 가상 미터 시험이 120초를 넘기면 Agent를 부르지 않고 limit_time (통과여도 성공 아님)."""
    monkeypatch.setattr(repair_agent, "MAX_SECONDS", 0.05)
    item = Item("normal", "volt_avg", None if first_ok else "range", 1.0)

    def slow_test(_profile):
        time.sleep(0.06)
        return TwinTestResult(items=[item])

    model = fake_model([[("lookup_profile", {})]])
    r = run_attempt(gimac_profile, 1, repair_pages.get, model=model, run_test=slow_test)
    assert r.stop == "limit_time" and not r.passed and len(r.spans) == 1
    assert model.prompts == []  # 모델을 부르지 않음


def _calls(*results: tuple[TwinTestResult, float]):
    """정해진 순서로 (결과, 걸린 초)를 돌려주는 가짜 시험. calls에 부른 횟수가 쌓임."""
    queue, calls = list(results), []

    def run(_profile):
        out, sleep = queue.pop(0) if queue else (_failing(None), 0)
        calls.append(out)
        time.sleep(sleep)
        return out

    return run, calls


def test_late_first_test_not_reused(gimac_profile, repair_pages, fake_model, monkeypatch):
    """첫 시험이 기한을 넘기고 통과 → 다음 시도는 그 결과를 쓰지 않고 다시 시험."""
    monkeypatch.setattr(repair_agent, "MAX_SECONDS", 0.05)
    run, calls = _calls(*[(TwinTestResult(items=[Item("normal", "volt_avg")]), 0.06)] * 3)
    r = repair(gimac_profile, repair_pages.get, model=fake_model([]), run_test=run)
    assert [a.stop for a in r] == ["limit_time"] * 3 and not any(a.passed for a in r)
    assert len(calls) == 3


def test_late_retest_not_reused(gimac_profile, repair_pages, fake_model, fix_turns, monkeypatch):
    """재시험이 통과해도 기한을 넘겼으면 성공이 아님 → 다음 시도는 고친 프로파일을 다시 시험."""
    monkeypatch.setattr(repair_agent, "MAX_SECONDS", 0.3)
    ok = TwinTestResult(items=[Item("normal", "volt_avg")])
    run, calls = _calls((_failing(None), 0), (ok, 0.4), (_failing(None), 0))
    model = fake_model(fix_turns["word_swap"])
    r = repair(inject(gimac_profile, "word_swap"), repair_pages.get, model=model, run_test=run)
    assert (
        r[0].stop == "limit_time" and not r[0].passed and r[0].retest == {"passed": 1, "total": 1}
    )
    # 2번째 시도는 늦은 통과 결과 대신 고친 프로파일을 새로 시험 (3번째 시도는 기한 안의 그 결과를 이어 씀)
    assert len(calls) == 3 and r[1].spans[0]["result"] == "fail" and not any(a.passed for a in r)


def test_batched_retest_patch_retest_blocked(gimac_profile, repair_pages, fake_model):
    """한 응답에 patch · 재시험 · 추가 수정 · 두 번째 재시험 → 재시험 1번, 뒤의 호출은 훅이 막음."""
    more = {"point_ids": ["volt_avg"], "name": "address", "value": "1", "page": 1, "text": VOLT_ROW,
            "reason": "30001"}  # fmt: skip
    turns = [[("read_manual_page", {"page": 6})],
             [PATCH, ("run_twin_test", {}), ("patch_profile", more),
              ("run_twin_test", {})]]  # fmt: skip
    ok = TwinTestResult(items=[Item("normal", "volt_avg")])
    run, calls = _calls((_failing(None), 0), (ok, 0))
    broken = inject(gimac_profile, "word_swap")
    r = run_attempt(broken, 1, repair_pages.get, model=fake_model(turns), run_test=run)
    assert len(calls) == 2 and r.passed and r.stop == "done"
    assert [s["tool"] for s in r.spans] == ["run_twin_test", "read_manual_page", "patch_profile", "run_twin_test"]  # fmt: skip
    assert r.profile["points"][0]["source"]["address"] == 0
    assert {c["field"] for c in r.changes} == {"wordOrder"}


def test_session_retest_once_then_frozen(gimac_profile, repair_pages):
    """도구 안에서도: patch 전 시험 거절 · patch 뒤 1번 · 재시험 뒤 patch · 재시험 거절."""
    ok = TwinTestResult(items=[Item("normal", "volt_avg")])
    s = RepairSession(inject(gimac_profile, "word_swap"), repair_pages.get, run_test=lambda _: ok)
    assert "patch_profile로 고친 뒤에만" in s.run_twin_test()["rejected"]
    s.read_manual_page(6)
    assert s.patch_profile(["*"], "wordOrder", "ABCD", 6, SWAP, "SWAP")["ok"]
    assert s.run_twin_test() == {"summary": "1항목 통과", "passed": 1, "total": 1, "failed": []}
    out = s.patch_profile(["volt_avg"], "address", "1", 1, VOLT_ROW, "30001")
    assert "재시험을 시작한 뒤" in out["rejected"] and s.tested_at is not None
    assert "이미 1번" in s.run_twin_test()["rejected"]


def test_system_prompt_names_evidence_places_and_batching():
    """근거 위치(각주 · 형식 설명 · 설정 칸, 머리글 · 3xxxx 안 됨) · 한 줄 복사 · point_ids 묶기를 알려 줌."""
    prompt = " ".join(repair_agent.SYSTEM_PROMPT.split())
    for words in ("한 줄을 글자 그대로 복사", "합치거나", "각주", "F218", "설정 칸(4xxxx)", "6쪽 SWAP 설정 행",
                  "표 머리글 · 3xxxx 행은 안 된다", "point_ids에 모아 patch_profile을 1번만",
                  "한 응답에서 read_manual_page를 함께", "patch_profile → validate_profile → run_twin_test는 한 응답에서"):  # fmt: skip
        assert words in prompt


def test_long_page_sends_evidence_lines_only(gimac_profile, repair_pages):
    """긴 쪽(1500자 넘음)은 근거 후보 줄만 모델에 보냄. 근거 검사는 전체 쪽 원문 기준 — find로 다른 줄도 받음."""
    rows = [f"{30101 + 2 * i} {100 + 2 * i} 4 고조파 {i}차 0 ~ 100 % F004 R O" for i in range(60)]
    long6 = "\n".join(
        [
            *rows,
            SWAP + " 0x0000 : On, 0x5555 : off - F038 R 0x0000",
            "*40000번지는 SWAP 적용치 않음",
        ]
    )
    s = RepairSession(inject(gimac_profile, "word_swap"), (repair_pages | {6: long6}).get)
    out = s.read_manual_page(6)
    assert (
        out.startswith('<document page="6" lines="2/62">') and "고조파" not in out and SWAP in out
    )
    assert "30121 120 4 고조파 10차" in s.read_manual_page(6, find="30121")
    assert s.patch_profile(["*"], "wordOrder", "ABCD", 6, SWAP, "SWAP")["ok"]
    short = s.read_manual_page(1)  # 1쪽(2천 자 남짓)도 길어 Giga 비고 줄만
    assert "Giga 카운터 값(30531)" in short and "평균 전압" not in short


E_ROW = "30033 32 4 순방향유효전력량 0 ~ 999,999,999.9 Wh F004 R O 전력량 Read 시 Giga 카운터 값(30531)을 합산 필요"  # fmt: skip
E_ORIG, E_ONE = "(raw + giga * 1e+09) * 0.001", "(raw + giga * 1e+09) * 1"


@pytest.mark.parametrize("next_attempt", [False, True])
@pytest.mark.parametrize(("first", "then"), [(("scale", "1"), ("expr", E_ORIG)), (("expr", E_ONE), ("scale", "0.001"))])  # fmt: skip
def test_revert_across_scale_and_expr_rejected(gimac_profile, repair_pages, first, then, next_attempt):  # fmt: skip
    """scale · expr는 같은 transform.expr — 서로 바꿔 써서 앞 값으로 되돌리기도 거절 (같은 시도 · 다음 시도)."""
    point = next(p for p in gimac_profile["points"] if p["pointId"] == "energy_active_import")
    point["transform"]["expr"] = E_ORIG
    s = RepairSession(gimac_profile, repair_pages.get)
    field, value = first
    assert s.patch_profile(["energy_active_import"], field, value, 1, E_ROW, "x")["ok"]
    if next_attempt:
        s = RepairSession(s.profile, repair_pages.get, s.changes)
    field, value = then
    out = s.patch_profile(["energy_active_import"], field, value, 1, E_ROW, "x")
    assert out["ok"] is False and "되돌리는" in out["rejected"]
