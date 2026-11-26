"""ai 파이프라인 한도 ↔ infra 상태 머신 · Lambda 설정 — 언어 경계를 넘는 상수가 서로 맞는지.

값은 `infra/lib/stacks/pipeline.ts`에서 읽는다. 한쪽만 바꾸면 이 시험이 실패한다.
"""

import re
from pathlib import Path

import pytest

from autobridge_ai.pipeline import limits

pytestmark = pytest.mark.contract

PIPELINE_TS = Path(__file__).resolve().parents[3] / "infra/lib/stacks/pipeline.ts"
# parse · standardize는 쪽 묶음을 점유해 읽는다 (pipeline/claims.py)
CLAIMING_STEPS = {"parse", "standardize"}


@pytest.fixture(scope="module")
def stack() -> str:
    if not PIPELINE_TS.is_file():
        pytest.skip(f"infra 코드가 없음: {PIPELINE_TS}")
    return PIPELINE_TS.read_text(encoding="utf-8")


def _number(stack: str, name: str) -> int:
    found = re.search(rf"const {name}\b[^=]*= ([\d_]+);", stack)
    assert found, f"pipeline.ts에서 {name}을 찾지 못함"
    return int(found.group(1).replace("_", ""))


def _timeouts(stack: str) -> dict[str, int]:
    """단계 이름 → Lambda 제한 시간(초). LONG_STEPS만 LONG_TIMEOUT_S, 나머지는 STEP_TIMEOUT_S."""
    steps = re.search(r"STEPS = \[([^\]]+)\]", stack)
    long_steps = re.search(r"LONG_STEPS\b[^=]*= \[([^\]]*)\]", stack)
    assert steps and long_steps, "pipeline.ts에서 STEPS · LONG_STEPS를 찾지 못함"
    long_names = set(re.findall(r"'([a-z]+)'", long_steps.group(1)))
    short, long_ = _number(stack, "STEP_TIMEOUT_S"), _number(stack, "LONG_TIMEOUT_S")
    return {
        s: long_ if s in long_names else short for s in re.findall(r"'([a-z]+)'", steps.group(1))
    }


def test_claim_outlives_every_claiming_step(stack):
    """묶음 점유 만료는 묶음을 가져가는 단계의 Lambda 제한 시간보다 길어야 한다.

    짧으면 아직 읽고 있는 느린 묶음을 다른 호출이 끊긴 호출로 보고 다시 가져가 같은 쪽을 두 번 읽는다."""
    timeouts = _timeouts(stack)
    assert set(timeouts) >= CLAIMING_STEPS
    longest = max(timeouts[s] for s in CLAIMING_STEPS)
    assert longest < limits.CLAIM_S, (limits.CLAIM_S, longest)


def test_group_budget_fits_inside_claiming_steps(stack):
    """묶음 하나의 시간 예산은 단계 제한 시간 안에 들어가야 한다 (안 그러면 묶음을 하나도 가져가지 않는다)."""
    timeouts = _timeouts(stack)
    assert all(timeouts[s] > limits.GROUP_BUDGET_S for s in CLAIMING_STEPS)


def test_repair_limit_matches_state_machine(stack):
    """수리 횟수: 상태 머신 Choice(attempt < MAX_ATTEMPT)와 로컬 실행기 · 작업 기록(max)이 같은 값."""
    assert _number(stack, "MAX_ATTEMPT") == limits.MAX_REPAIR
