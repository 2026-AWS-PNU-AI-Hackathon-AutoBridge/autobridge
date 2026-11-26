"""수리 Agent 실제 Sonnet — 고장 2종(순서 뒤집기 · Giga 누락) 자동 수리 (docs/ai/features/repair-agent.md 9절).

AWS 자격 증명이 필요합니다(eval job만). 쪽 글자는 AUTOBRIDGE_GIMAC_PDF가 있으면 실제 PDF, 없으면
fixture 합성 쪽. 시험 기록은 메모리에만 남깁니다(DynamoDB에 쓰지 않음).
"""

import json
import os

import pytest

from autobridge_ai.agents.repair_agent import MAX_ATTEMPTS, MAX_TOKENS, MAX_TOOL_CALLS, repair
from autobridge_ai.agents.tools.repair_tools import RepairSession
from autobridge_ai.twin.faults import inject

pytestmark = pytest.mark.eval


@pytest.fixture(scope="module")
def pdf_pages() -> dict[int, str] | None:
    if not (path := os.environ.get("AUTOBRIDGE_GIMAC_PDF")):
        return None
    import pdfplumber

    with pdfplumber.open(path) as pdf:
        return {n: page.extract_text() or "" for n, page in enumerate(pdf.pages, 1)}


@pytest.mark.parametrize("fault", ["word_swap", "giga_missing"])
def test_sonnet_repairs_fault(fault, gimac_profile, repair_pages, pdf_pages):
    pages = pdf_pages or repair_pages
    records: list[dict] = []
    results = repair(inject(gimac_profile, fault), pages.get, record=records.append)
    summary = {
        "fault": fault,
        "pdf": pdf_pages is not None,
        "attempts": [
            {"attempt": a.attempt, "passed": a.passed, "stop": a.stop, "failure": a.failure,
             "tools": [s["tool"] for s in a.spans], "tokens": a.tokens,
             "ms": a.spans[-1]["startMs"] + a.spans[-1]["durMs"], "patch": a.patch,
             "evidence": a.evidence, "retest": a.retest}
            for a in results
        ],
    }  # fmt: skip
    print(json.dumps(summary, ensure_ascii=False))
    last = results[-1]
    assert last.passed and last.retest == {"passed": 24, "total": 24}
    # no_fault는 carry로 이어받은 성공만 — 앞 시도의 patch · 근거가 있고 이어받은 재시험이 24/24
    if last.stop == "no_fault":
        prev = results[-2] if len(results) > 1 else None
        assert prev and prev.patch and prev.evidence  # patch 없는 no_fault는 실패
        assert last.patch and (last.patch, last.evidence) == (prev.patch, prev.evidence)
    else:
        assert last.stop == "done"
    assert len(results) <= MAX_ATTEMPTS
    assert all(len(a.spans) <= 1 + MAX_TOOL_CALLS for a in results)
    assert all(a.tokens <= MAX_TOKENS for a in results)  # 시도마다 입력 + 출력 4만 이하
    assert all(
        a.stop in ("done", "limit_tools", "limit_time", "limit_tokens") for a in results[:-1]
    )
    fixed = {p["pointId"]: p for p in last.profile["points"]}
    want = {p["pointId"]: p for p in gimac_profile["points"]}
    for pid in ("volt_avg", "curr_avg", "power_active_total", "energy_active_import"):
        assert fixed[pid]["source"]["wordOrder"] == want[pid]["source"]["wordOrder"]
    keyword = "swap" if fault == "word_swap" else "giga"
    assert keyword in last.evidence["text"].lower()
    if fault == "giga_missing":  # 에너지 포인트 5개 모두 Giga 합산 (시험이 잡는 1개만이 아님)
        assert RepairSession(last.profile, pages.get).validate_profile()["errors"] == 0
