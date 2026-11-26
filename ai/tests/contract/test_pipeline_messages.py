"""PipelineInput · StepOutput — 단계 9개의 입력 · 출력이 messages.schema.json을 통과하고, 테이블 키가 계약과 같음."""

import boto3
import jsonschema
import pytest
from moto import mock_aws

from autobridge_ai.pipeline import handlers as h
from autobridge_ai.pipeline.local_runner import run_pipeline
from autobridge_ai.store.dynamodb import JOB_KEY, JOB_LOGS_KEY, TRACES_KEY

pytestmark = pytest.mark.contract
STEPS = ("inspect", "parse", "standardize", "validate", "generate", "twintest", "repair", "finish", "fail")  # fmt: skip


def _schema(load_contract, name: str) -> jsonschema.Draft202012Validator:
    root = load_contract("messages.schema.json")
    ref = {"$schema": root["$schema"], "$defs": root["$defs"], "$ref": f"#/$defs/{name}"}
    return jsonschema.Draft202012Validator(ref)


@pytest.fixture
def dry_aws(clean_env, create_table):
    clean_env.setenv("AWS_DEFAULT_REGION", "ap-northeast-2")
    with mock_aws():
        create_table("autobridge_jobs", JOB_KEY)
        boto3.client("s3").create_bucket(
            Bucket="autobridge-local",
            CreateBucketConfiguration={"LocationConstraint": "ap-northeast-2"},
        )
        yield


def test_steps_take_pipeline_input_and_give_step_output(load_contract, dry_aws):
    """계약 예시 PipelineInput(+ 스모크 dryRun)으로 단계 9개를 부르면 모두 StepOutput 모양."""
    example = load_contract("examples.json")["messages"]["PipelineInput"]
    _schema(load_contract, "PipelineInput").validate(example)
    out_schema = _schema(load_contract, "StepOutput")
    out_schema.validate(load_contract("examples.json")["messages"]["StepOutput"])
    assert len(STEPS) == 9
    msg = {**example, "dryRun": True}  # 스모크 L2 입력 (계약 v1.2 선택 칸)
    _schema(load_contract, "PipelineInput").validate(msg)
    for name in STEPS:
        event = {"message": msg, "error": {"Error": "X", "Cause": ""}} if name == "fail" else msg
        out = getattr(h, name)(event, None)
        out_schema.validate(out)
        assert out["jobId"] == example["jobId"]


def test_local_pipeline_request_runs(load_contract, dry_aws):
    """I7 LocalPipelineRequest 예시(deviceId 없음)를 로컬 실행기가 받음."""
    request = load_contract("examples.json")["internal"]["I7"]["request"]
    _schema(load_contract, "StepOutput").validate(run_pipeline({**request, "dryRun": True}))


@pytest.mark.parametrize(("table", "key"), [("autobridge_jobs", (JOB_KEY, None)), ("autobridge_traces", TRACES_KEY), ("autobridge_job_logs", JOB_LOGS_KEY)])  # fmt: skip
def test_table_keys_match_contract(load_contract, table, key):
    spec = next(t for t in load_contract("dynamodb-tables.json")["tables"] if t["name"] == table)
    assert (spec["partitionKey"], spec["sortKey"]) == key
    assert spec["ttlAttribute"] == ("ttl" if table != "autobridge_jobs" else None)
