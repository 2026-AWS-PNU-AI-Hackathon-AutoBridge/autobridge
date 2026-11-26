"""Bedrock 계량 — 단계마다 쓴 토큰이 작업 tokens · costUsd · 기록에 모두 더해지고, 작업 토큰 상한이 걸린다."""

import pytest
from tests.unit.pipeline.support import job_logs, put_job

from autobridge_ai.pipeline import handlers as h
from autobridge_ai.pipeline import limits
from autobridge_ai.pipeline.metering import TokenBudgetError
from autobridge_ai.store.dynamodb import get_job, jobs_table

REQ = {"jobId": "job_1", "entry": "full", "fault": None}


def _tokens() -> dict:
    job = get_job("job_1")
    assert job is not None
    return {"tokens": job["tokens"], "cost": float(job["costUsd"])}


def test_standardize_tokens_are_added_to_job(aws, bedrock):
    """표준 매핑(interpret 모델) 호출도 작업 토큰 · 비용에 더하고 standardize 단계 기록을 남긴다."""
    put_job(device={"vendor": "LS ELECTRIC", "model": "GIMAC1000"})  # 제조사 찾기는 부르지 않음
    h.inspect(REQ)
    h.parse(REQ, bedrock=bedrock)
    after_parse = _tokens()
    assert after_parse["tokens"] == {"input": 100, "output": 50}  # Excel 열 의미 1번
    h.standardize(REQ, bedrock=bedrock)
    after = _tokens()
    assert len(bedrock.calls) == 2  # 열 의미 + 표준 매핑
    assert after["tokens"] == {"input": 200, "output": 100}
    assert after["cost"] > after_parse["cost"]
    line = job_logs()[-1]
    assert (line["step"], line["level"]) == ("standardize", "info")
    assert line["message"].startswith("표준 매핑")


def test_standardize_stops_at_job_token_limit(aws, bedrock):
    """읽기에서 상한을 다 쓴 작업은 표준 매핑을 부르지 않고 멈춘다 (작업은 Catch → failed)."""
    put_job(device={"vendor": "LS ELECTRIC", "model": "GIMAC1000"})
    h.inspect(REQ)
    h.parse(REQ, bedrock=bedrock)
    jobs_table().update_item(
        Key={"jobId": "job_1"},
        UpdateExpression="SET tokens = :t",
        ExpressionAttributeValues={":t": {"input": limits.JOB_TOKEN_LIMIT, "output": 0}},
    )
    calls = len(bedrock.calls)
    with pytest.raises(TokenBudgetError):
        h.standardize(REQ, bedrock=bedrock)
    assert len(bedrock.calls) == calls
