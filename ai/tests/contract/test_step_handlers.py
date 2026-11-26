"""infra 상태 머신 · Lambda가 부르는 핸들러 이름이 ai 코드에 있는지 — 이름이 어긋나면 배포 뒤에야 터진다."""

import re
from pathlib import Path

import pytest

from autobridge_ai.pipeline import handlers

pytestmark = pytest.mark.contract

PIPELINE_TS = Path(__file__).resolve().parents[3] / "infra/lib/stacks/pipeline.ts"


@pytest.fixture(scope="module")
def stack() -> str:
    if not PIPELINE_TS.is_file():
        pytest.skip(f"infra 코드가 없음: {PIPELINE_TS}")
    return PIPELINE_TS.read_text(encoding="utf-8")


def test_every_lambda_handler_exists(stack):
    steps = re.search(r"STEPS = \[([^\]]+)\]", stack)
    assert steps, "pipeline.ts에서 STEPS를 찾지 못함"
    names = set(re.findall(r"'([a-z]+)'", steps.group(1)))
    names |= set(re.findall(r"fn\('[\w-]+', '([a-z]+)'", stack))  # 단계 밖 Lambda (alert 등)
    assert names >= {"inspect", "parse", "fail", "alert"}
    missing = sorted(n for n in names if not callable(getattr(handlers, n, None)))
    assert missing == [], f"handlers에 없는 핸들러: {missing}"


def test_regression_entry_is_handled(stack, monkeypatch):
    """정기 시험(entry=regression)이 상태 머신에서 가는 단계는 그 입력을 정기 시험으로 처리한다 (작업을 찾지 않음)."""
    from autobridge_ai.twin import regression

    assert "regression" in stack
    monkeypatch.setattr(regression, "handle_regression", lambda event, deadline: {"failed": []})
    event = {"jobId": "regression-x", "entry": "regression", "fault": None, "deviceId": None}
    for name in ("twintest", "finish", "regression"):
        assert getattr(handlers, name)(event, None)["ok"] is True
