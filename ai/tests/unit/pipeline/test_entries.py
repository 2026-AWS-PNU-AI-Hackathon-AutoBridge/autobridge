"""단계 밖 진입점 — 정기 시험 · 경보 · 오류 요약 · 수리 Runtime 클라이언트."""

import json
import time

import pytest
from tests.unit.pipeline.support import (
    LambdaContext,
)

from autobridge_ai.pipeline import handlers as h
from autobridge_ai.pipeline import limits
from autobridge_ai.pipeline.steps import fail as fail_step
from autobridge_ai.pipeline.steps.repair import invoke_repair_agent
from autobridge_ai.settings import get_settings


def test_regression_entry_runs_regular_test_not_twintest(aws, monkeypatch):
    """Scheduler 입력(entry=regression, 작업 없음): twintest · finish · regression이 정기 시험으로 보내고
    작업 표는 건드리지 않음. Lambda 남은 시간으로 마감을 정함."""
    from autobridge_ai.twin import regression

    seen = []

    def run(event, *, deadline):
        seen.append((event["entry"], deadline))
        return {"failed": []}

    monkeypatch.setattr(regression, "handle_regression", run)
    req = {"jobId": "regression-1", "entry": "regression", "fault": None, "deviceId": None}
    assert h.twintest(req, LambdaContext(600))["passed"] is True
    assert h.regression(req, LambdaContext(600))["passed"] is True
    assert h.finish(req | {"passed": True})["ok"] is True
    assert h.fail({"message": req, "error": {"Error": "X", "Cause": "boom"}})["ok"] is False
    assert [e for e, _ in seen] == ["regression", "regression"]
    assert all(d < time.monotonic() + 600 - limits.REGRESSION_MARGIN_S + 1 for _, d in seen)
    monkeypatch.setattr(regression, "handle_regression", lambda event, deadline: {"failed": ["p1"]})
    assert h.twintest(req)["passed"] is False


def test_alert_entry_point_is_in_steps_module(monkeypatch):
    """경보 Lambda는 steps 이미지의 handlers.alert — pipeline/alert.handler로 넘김."""
    from autobridge_ai.pipeline import alert

    monkeypatch.setattr(alert, "handler", lambda event, context=None: {"got": event})
    assert h.alert({"x": 1}) == {"got": {"x": 1}}


@pytest.mark.parametrize(
    ("cause", "summary"),
    [
        (
            json.dumps(
                {
                    "errorType": "ClientError",
                    "errorMessage": "User: arn:aws:sts::123456789012:assumed-role/x is not authorized",
                    "stackTrace": ['  File "/var/task/a.py"'],
                }
            ),
            "ClientError: User: arn:*** is not authorized",
        ),
        ("account 123456789012 denied", "account *** denied"),
        ("x" * 500, "x" * fail_step.MAX_ERROR_CHARS),
        (None, ""),
    ],
)
def test_error_summary_hides_trace_and_account(cause, summary):
    assert fail_step.error_summary(cause) == summary


def test_repair_runtime_client_waits_for_agent_and_retries_once(clean_env, monkeypatch):
    """AWS 경로: invoke_agent_runtime 클라이언트는 Agent 상한보다 길게 기다리고(read_timeout) 재시도는 1번."""
    from botocore.stub import Stubber

    from autobridge_ai.runtime import client as rc
    from autobridge_ai.store import client as aws_client

    clean_env.setenv(
        "AUTOBRIDGE_REPAIR_RUNTIME_ARN", "arn:aws:bedrock-agentcore:ap-northeast-2:0:runtime/r"
    )
    clean_env.setenv("AWS_ACCESS_KEY_ID", "testing")
    clean_env.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    get_settings.cache_clear()
    agentcore = aws_client(
        "bedrock-agentcore", get_settings(), config=rc._config(rc.RUNTIME_WAIT_S)
    )
    assert agentcore.meta.config.read_timeout == rc.RUNTIME_WAIT_S > 150
    assert agentcore.meta.config.retries["total_max_attempts"] == 2
    import io

    from botocore.response import StreamingBody

    body = json.dumps({"profile": None}).encode()
    with Stubber(agentcore) as stub:
        stub.add_response(
            "invoke_agent_runtime",
            {
                "response": StreamingBody(io.BytesIO(body), len(body)),
                "contentType": "application/json",
                "statusCode": 200,
            },
        )
        assert invoke_repair_agent({"jobId": "j", "attempt": 1}) == {"profile": None}
    get_settings.cache_clear()
