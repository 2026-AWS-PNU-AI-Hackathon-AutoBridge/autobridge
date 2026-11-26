"""autobridge_jobs — AI 칸만 UpdateItem, 상태 전이표(docs/backend/data-model.md) · 이전 상태 조건 · traces 추가만."""

import boto3
import pytest
from botocore.exceptions import ClientError
from moto import mock_aws

from autobridge_ai.store.dynamodb import (
    AI_TRANSITIONS,
    add_job_log,
    add_job_tokens,
    get_job,
    job_logs_table,
    jobs_table,
    put_traces,
    raise_job_progress,
    traces_table,
    update_job,
)
from autobridge_ai.store.s3 import put_json, update_json


@pytest.fixture
def tables(clean_env, create_table):
    clean_env.setenv("AWS_DEFAULT_REGION", "ap-northeast-2")
    with mock_aws():
        create_table("autobridge_jobs", "jobId")
        create_table("autobridge_traces", "jobId", "sk")
        create_table("autobridge_job_logs", "jobId", "seq")
        jobs_table().put_item(Item={"jobId": "job_1", "status": "queued", "reviewLeft": 0})
        yield


def _code(exc: pytest.ExceptionInfo) -> str:
    return exc.value.response["Error"]["Code"]


def test_status_follows_transition_table(tables):
    update_job("job_1", {"step": "inspect"}, status=("queued", "running"))
    with pytest.raises(ClientError) as exc:  # 이전 상태가 다르면 조건 실패
        update_job("job_1", {}, status=("queued", "running"))
    assert _code(exc) == "ConditionalCheckFailedException"
    update_job("job_1", {"progress": {"done": 1, "total": 2}, "elapsedS": 1.5})
    update_job("job_1", {}, status=("running", "review"))
    job = get_job("job_1")
    assert job["status"] == "review" and job["progress"] == {"done": 1, "total": 2}
    assert job["elapsedS"] == 1.5 and job["reviewLeft"] == 0  # Spring 칸은 그대로


@pytest.mark.parametrize(
    ("before", "after"),
    [
        ("queued", "review"),
        ("review", "approved"),
        ("running", "needs_human"),
        ("repairing", "failed"),
    ],
)
def test_transition_outside_table_is_rejected(tables, before, after):
    assert (before, after) not in AI_TRANSITIONS
    with pytest.raises(ValueError, match="전이표"):
        update_job("job_1", {}, status=(before, after))


def test_only_ai_columns_and_existing_job(tables):
    for col in ("reviewLeft", "status", "type"):
        with pytest.raises(ValueError, match="AI 칸"):
            update_job("job_1", {col: 1})
    with pytest.raises(ClientError) as exc:  # 없는 작업을 UpdateItem으로 만들지 않음
        update_job("job_x", {"step": "inspect"})
    assert _code(exc) == "ConditionalCheckFailedException" and get_job("job_x") is None


def test_failed_job_takes_no_step_records(tables):
    update_job("job_1", {"error": {"code": "X"}}, status=({"queued", "running"}, "failed"))
    with pytest.raises(ClientError):
        update_job("job_1", {"step": "parse"})
    assert get_job("job_1")["status"] == "failed"


def test_progress_never_goes_back(tables):
    """늦게 도착한 작은 done(쓰기 순서 역전)은 쓰지 않음 — 순서를 섞어 써도 가장 큰 값이 남음.

    동시성 자체는 DynamoDB 조건식의 원자성에 맡깁니다. moto는 조건 확인과 쓰기 사이가 원자적이지 않아
    스레드로 부르면 시험이 흔들리므로(CI에서 6/8로 실패), 동시 호출이 낼 수 있는 쓰기 순서를 차례로 재현합니다."""
    assert raise_job_progress("job_1", 2, 4) is True
    assert raise_job_progress("job_1", 1, 4) is False  # 먼저 읽고 늦게 쓴 호출
    assert get_job("job_1")["progress"] == {"done": 2, "total": 4}
    wrote = [raise_job_progress("job_1", n, 8) for n in [3, 8, 5, 1, 7, 2, 6, 4]]
    assert wrote == [True, True, False, False, False, False, False, False]
    assert get_job("job_1")["progress"] == {"done": 8, "total": 8}


def test_traces_are_added_once(tables):
    spans = [{"tool": "read_manual_page", "durMs": 5}, {"seq": 7, "tool": "patch_profile"}]
    assert put_traces("job_1", 1, spans, {"failure": "range"}) == 2
    items = traces_table().scan()["Items"]
    assert sorted(i["sk"] for i in items) == ["a1#0001", "a1#0007"]
    assert all(i["failure"] == "range" and i["ttl"] > 0 for i in items)
    assert all(i["attempt"] == 1 for i in items)
    with pytest.raises(ClientError):
        put_traces("job_1", 1, spans[:1], {})


def test_update_json_retries_after_other_writer(tables):
    """If-Match 쓰기: 읽은 뒤 다른 호출이 먼저 쓰면(412) 다시 읽어 고쳐 둘 다 남김."""
    boto3.client("s3").create_bucket(
        Bucket="autobridge-local",
        CreateBucketConfiguration={"LocationConstraint": "ap-northeast-2"},
    )
    put_json("jobs/job_1/extract.json", {"reads": {}})
    first = []

    def change(x):
        if not first:  # 읽은 뒤 다른 호출이 먼저 씀 → If-Match 실패 → 다시 읽어 고침
            first.append(1)
            put_json("jobs/job_1/extract.json", {"reads": {"0": "other"}})
        x["reads"]["1"] = "mine"

    assert update_json("jobs/job_1/extract.json", change) == {"reads": {"0": "other", "1": "mine"}}


class _StaleFirstQuery:
    """첫 Query만 한 줄 앞의 결과를 돌려주는 표 — 다른 호출과 같은 '마지막 줄'을 읽은 경우 재현."""

    def __init__(self, table, stale):
        self.table, self.stale = table, stale

    def query(self, **kw):
        stale, self.stale = self.stale, None
        return {"Items": stale} if stale is not None else self.table.query(**kw)

    def put_item(self, **kw):
        return self.table.put_item(**kw)


def test_tokens_add_up_and_log_seq_collision_retries(tables):
    """토큰은 8번 더하면 합계가 맞음. 기록 줄은 seq가 겹치면(같은 마지막 줄을 읽은 호출) 다음 번호로 다시 써서
    남의 줄을 덮지 않음. 동시성은 DynamoDB 조건식의 원자성에 맡기고, moto는 조건 확인과 쓰기가 원자적이지
    않아 스레드 대신 쓰기 순서 · 충돌을 재현합니다."""
    update_job("job_1", {"tokens": {"input": 0, "output": 0}})  # inspect가 만들어 둠
    for n in range(8):
        add_job_tokens("job_1", 100, n)
    job = get_job("job_1")
    assert job["tokens"] == {"input": 800, "output": 28} and job["reviewLeft"] == 0
    assert [add_job_log("job_1", "parse", "info", f"묶음 {n}") for n in range(2)] == [
        "0001",
        "0002",
    ]
    first = [{"jobId": "job_1", "seq": "0001"}]  # 다른 호출이 0002를 쓰기 전에 읽은 결과
    table = _StaleFirstQuery(job_logs_table(), first)
    assert (
        add_job_log("job_1", "parse", "info", "묶음 2", table=table) == "0003"
    )  # 0002 충돌 → 다시
    items = job_logs_table().query(KeyConditionExpression="jobId = :j", ExpressionAttributeValues={":j": "job_1"})["Items"]  # fmt: skip
    assert [(i["seq"], i["message"]) for i in items] == [("0001", "묶음 0"), ("0002", "묶음 1"), ("0003", "묶음 2")]  # fmt: skip
    keys = {"jobId", "seq", "ts", "step", "level", "message", "ttl"}
    assert {k for i in items for k in i} == keys
    update_job("job_1", {}, status=("queued", "failed"))
    with pytest.raises(ClientError):  # failed 뒤에는 토큰을 더하지 않음
        add_job_tokens("job_1", 1, 1)
