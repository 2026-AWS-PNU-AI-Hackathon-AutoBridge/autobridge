"""ParsePages — 묶음 점유 · 대조 실행권 · 진행률 · Lambda 남은 시간 · 작업 토큰 상한."""

import time

import pytest
from tests.support import ddb_resource
from tests.unit.pipeline.support import (
    FailingBedrock,
    LambdaContext,
    put_job,
)

from autobridge_ai.pipeline import handlers as h
from autobridge_ai.pipeline import limits
from autobridge_ai.pipeline.metering import TokenBudgetError
from autobridge_ai.pipeline.steps import parse as parse_step
from autobridge_ai.store.dynamodb import get_job, jobs_table
from autobridge_ai.store.s3 import get_json, job_key, update_json


def test_parse_calls_split_groups_and_combine_once(aws, bedrock, core_pdf_pages):
    """ParsePages: 입력은 PipelineInput 그대로. 다른 호출이 읽는 중인 묶음은 건너뛰고, 끊긴 호출의 오래된
    표시 · 실패한 호출의 표시는 다시 가져가며, 묶음이 모두 모인 뒤 한 번만 대조."""
    pdf = core_pdf_pages(5)
    aws.put_object(Bucket="autobridge-local", Key="uploads/doc_3/source.pdf", Body=pdf.read_bytes())
    put_job(doc={"docKey": "doc_3", "fileName": "m.pdf", "docType": "pdf"})
    req = {"jobId": "job_1", "entry": "full", "fault": None}
    h.inspect(req)
    key = job_key("job_1", "extract.json")
    assert get_json(key)["inspection"]["pageGroups"] == [[1, 2, 3, 4], [4, 5]]
    update_json(
        key, lambda x: x["reads"].update({"0": {"claimedAt": time.time()}})
    )  # 다른 호출이 읽는 중
    h.parse(req, bedrock=bedrock)
    assert len(bedrock.calls) == 1 and "parse" not in get_json(key)
    assert get_job("job_1")["progress"] == {"done": 1, "total": 2}
    stale = time.time() - limits.CLAIM_S - 1  # 단계 제한 시간에 끊긴 호출
    update_json(key, lambda x: x["reads"].update({"0": {"claimedAt": stale}}))
    with pytest.raises(ZeroDivisionError):  # 읽다가 실패 → 표시를 풀고 오류
        h.parse(req, bedrock=FailingBedrock())
    assert "0" not in get_json(key)["reads"]
    h.parse(req, bedrock=bedrock)  # 재시도
    h.parse(req, bedrock=bedrock)  # 늦게 온 Map 항목 — 읽을 것도 대조할 것도 없음
    extract = get_json(key)
    assert len(bedrock.calls) == 2 and extract["parse"]["codeRows"] == 20
    job = get_job("job_1")
    assert job["progress"] == {"done": 2, "total": 2}
    assert job["tokens"] == {"input": 200, "output": 100}  # 가짜 Bedrock 호출당 100 · 50
    logs = sorted(ddb_resource().Table("autobridge_job_logs").scan()["Items"], key=lambda i: i["seq"])  # fmt: skip
    assert [(i["seq"], i["step"], i["level"]) for i in logs] == [("0001", "parse", "info"), ("0002", "parse", "error"), ("0003", "parse", "info"), ("0004", "parse", "info")]  # fmt: skip
    assert "[4, 5]" in logs[0]["message"] and "ZeroDivisionError" in logs[1]["message"]
    assert logs[3]["message"].startswith("대조")


def test_combine_runs_once_with_lease(aws, bedrock, core_pdf_pages, monkeypatch):
    """대조 실행권: 다른 호출이 가진 동안은 대조하지 않고, 가진 호출이 실패하면 풀려 재시도가 한 번 대조."""
    aws.put_object(Bucket="autobridge-local", Key="uploads/doc_3/source.pdf", Body=core_pdf_pages(5).read_bytes())  # fmt: skip
    put_job(doc={"docKey": "doc_3", "fileName": "m.pdf", "docType": "pdf"})
    req = {"jobId": "job_1", "entry": "full", "fault": None}
    h.inspect(req)
    key = job_key("job_1", "extract.json")
    update_json(
        key, lambda x: x.update(combining={"claimedAt": time.time()})
    )  # 동시에 끝난 다른 호출
    h.parse(req, bedrock=bedrock)
    assert len(bedrock.calls) == 2 and "parse" not in get_json(key)
    real, runs = parse_step.combine_reads, []

    def boom(*a, **kw):
        raise RuntimeError("대조 실패")

    update_json(
        key, lambda x: x.update(combining={"claimedAt": time.time() - limits.CLAIM_S - 1})
    )  # 끊긴 호출
    monkeypatch.setattr(parse_step, "combine_reads", boom)
    with pytest.raises(RuntimeError):
        h.parse(req, bedrock=bedrock)
    assert "combining" not in get_json(key) and "parse" not in get_json(key)
    monkeypatch.setattr(
        parse_step, "combine_reads", lambda *a, **kw: runs.append(1) or real(*a, **kw)
    )
    h.parse(req, bedrock=bedrock)  # Lambda 재시도
    h.parse(req, bedrock=bedrock)  # 늦게 온 Map 항목
    extract = get_json(key)
    assert runs == [1] and extract["parse"]["codeRows"] == 20 and "combining" not in extract


def test_local_runner_reads_groups_at_once(aws, fake_bedrock, core_pdf_pages):
    """로컬 실행기 ParsePages: Map처럼 묶음 2개를 동시에 읽고(둘이 함께 기다려야 풀리는 장벽) 대조는 한 번."""
    import threading

    from autobridge_ai.pipeline.local_runner import _parse_pages

    pdf = core_pdf_pages(5)
    aws.put_object(Bucket="autobridge-local", Key="uploads/doc_3/source.pdf", Body=pdf.read_bytes())
    put_job(doc={"docKey": "doc_3", "fileName": "m.pdf", "docType": "pdf"})
    req = {"jobId": "job_1", "entry": "full", "fault": None}
    h.inspect(req)
    both = threading.Barrier(2, timeout=10)  # 차례로 읽으면 첫 호출이 여기서 깨짐

    def reply(kw):
        both.wait()
        return fake_bedrock.rows_from_code(pdf, fake_bedrock.pages(kw))

    bedrock = fake_bedrock(reply)
    assert _parse_pages(req, bedrock)["ok"] is True
    extract = get_json(job_key("job_1", "extract.json"))
    assert len(bedrock.calls) == 2 and extract["parse"]["codeRows"] == 20
    assert get_job("job_1")["progress"] == {"done": 2, "total": 2}


def test_parse_progress_not_reversed_by_late_writer(aws, bedrock, core_pdf_pages, monkeypatch):
    """먼저 읽은 호출(done=1)이 다른 호출의 done=2 뒤에 늦게 써도 진행률은 2 그대로."""
    aws.put_object(Bucket="autobridge-local", Key="uploads/doc_3/source.pdf", Body=core_pdf_pages(5).read_bytes())  # fmt: skip
    put_job(doc={"docKey": "doc_3", "fileName": "m.pdf", "docType": "pdf"})
    req = {"jobId": "job_1", "entry": "full", "fault": None}
    h.inspect(req)
    key = job_key("job_1", "extract.json")
    update_json(
        key, lambda x: x["reads"].update({"0": {"claimedAt": time.time()}})
    )  # 다른 호출이 읽는 중
    real = parse_step.raise_job_progress

    def late(job_id, done, total):  # 이 호출이 done=1을 쓰기 직전에 다른 호출이 done=2를 씀
        real(job_id, 2, total)
        return real(job_id, done, total)

    monkeypatch.setattr(parse_step, "raise_job_progress", late)
    h.parse(req, bedrock=bedrock)
    assert get_job("job_1")["progress"] == {"done": 2, "total": 2}


def test_parse_stops_before_lambda_timeout_and_standardize_finishes(aws, bedrock, core_pdf_pages):
    """남은 Lambda 시간이 묶음 하나의 예산보다 적으면 parse는 새 묶음을 가져가지 않고 passed=false로 끝냄.
    다음 단계(Standardize)가 남은 묶음 · 대조를 이어서 하고 표준화까지 간다."""
    aws.put_object(Bucket="autobridge-local", Key="uploads/doc_3/source.pdf", Body=core_pdf_pages(5).read_bytes())  # fmt: skip
    put_job(doc={"docKey": "doc_3", "fileName": "m.pdf", "docType": "pdf"})
    req = {"jobId": "job_1", "entry": "full", "fault": None}
    h.inspect(req)
    out = h.parse(req, LambdaContext(limits.GROUP_BUDGET_S - 1), bedrock=bedrock)
    assert out["passed"] is False and bedrock.calls == []
    h.standardize(req, LambdaContext(limits.GROUP_BUDGET_S + 60), bedrock=bedrock)
    assert "parse" in get_json(job_key("job_1", "extract.json"))
    assert get_job("job_1")["progress"] == {"done": 2, "total": 2}


def test_standardize_fails_clearly_when_reading_cannot_finish(aws, bedrock, core_pdf_pages):
    aws.put_object(Bucket="autobridge-local", Key="uploads/doc_3/source.pdf", Body=core_pdf_pages(5).read_bytes())  # fmt: skip
    put_job(doc={"docKey": "doc_3", "fileName": "m.pdf", "docType": "pdf"})
    req = {"jobId": "job_1", "entry": "full", "fault": None}
    h.inspect(req)
    with pytest.raises(RuntimeError, match="표 읽기"):
        h.standardize(req, LambdaContext(10), bedrock=bedrock)


def test_job_token_budget_stops_reading(aws, bedrock, core_pdf_pages):
    """작업이 쓴 토큰이 상한을 넘으면 다음 읽기를 시작하지 않고 멈춤 (작업은 Catch → failed)."""
    aws.put_object(Bucket="autobridge-local", Key="uploads/doc_3/source.pdf", Body=core_pdf_pages(5).read_bytes())  # fmt: skip
    put_job(doc={"docKey": "doc_3", "fileName": "m.pdf", "docType": "pdf"})
    req = {"jobId": "job_1", "entry": "full", "fault": None}
    h.inspect(req)
    jobs_table().update_item(
        Key={"jobId": "job_1"},
        UpdateExpression="SET tokens = :t",
        ExpressionAttributeValues={":t": {"input": limits.JOB_TOKEN_LIMIT, "output": 0}},
    )
    with pytest.raises(TokenBudgetError):
        h.parse(req, bedrock=bedrock)
    assert bedrock.calls == []
