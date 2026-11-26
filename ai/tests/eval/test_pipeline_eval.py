"""로컬 실행기(I7) A4 → review — 읽기 · 표준화는 실제 Bedrock, DynamoDB · S3는 moto. AWS 자격 증명 필요."""

from datetime import UTC, datetime

import boto3
import openpyxl
import pytest
from moto import mock_aws
from moto.core.config import DefaultConfig
from tests.support import ddb_resource

from autobridge_ai.pipeline.local_runner import run_pipeline
from autobridge_ai.settings import get_settings
from autobridge_ai.store.dynamodb import get_job, jobs_table

pytestmark = pytest.mark.eval
PASS_BEDROCK: DefaultConfig = {"core": {"mock_credentials": False, "passthrough": {"urls": [r"https://bedrock-runtime\..*"]}}}  # fmt: skip
ROWS = [
    ["REGISTER", "ADDRESS", "BYTE", "REGISTER NAME", "RANGE", "UNIT", "FORMAT", "속성", "SWAP", "비고"],
    ["30001", "0", "4", "평균 전압", "0 ~ 999.9k", "V", "F004", "R", "O", ""],
    ["30003", "2", "4", "평균 전류", "0 ~ 999.9k", "A", "F004", "R", "O", ""],
    ["30025", "24", "4", "TOTAL 유효전력", "-999.9k ~ 999.9k", "W", "F004", "R", "O", ""],
    ["30033", "32", "4", "순방향유효전력량", "0 ~ 999,999,999.9", "Wh", "F004", "R", "O",
     "전력량 Read 시 Giga 카운터 값(30531)을 합산 필요"],
    ["30531", "530", "2", "유효전력량 Giga 카운터", "0 ~ 999", "회", "F038", "R", "X", ""],
]  # fmt: skip
CONNECTION = {"transport": "modbus_tcp", "host": "10.0.0.5", "port": 502, "slaveId": 1}
CONNECTION |= {"baud": None, "parity": None, "deviceInstance": None, "pollMs": 1000}
CORE = {"volt_avg", "curr_avg", "power_active_total", "energy_active_import"}


def test_a4_to_review_with_real_bedrock(tmp_path):
    wb = openpyxl.Workbook()
    for r in ROWS:
        wb.active.append(r)
    wb.save(path := tmp_path / "gimac_core.xlsx")
    with mock_aws(config=PASS_BEDROCK):
        region = get_settings().aws_region
        ddb = boto3.client("dynamodb", region_name=region)
        for name, keys in (("autobridge_jobs", ["jobId"]), ("autobridge_job_points", ["jobId", "pointId"]), ("autobridge_traces", ["jobId", "sk"]), ("autobridge_job_logs", ["jobId", "seq"])):  # fmt: skip
            ddb.create_table(
                TableName=name,
                KeySchema=[
                    {"AttributeName": k, "KeyType": t}
                    for k, t in zip(keys, ("HASH", "RANGE"), strict=False)
                ],
                AttributeDefinitions=[{"AttributeName": k, "AttributeType": "S"} for k in keys],
                BillingMode="PAY_PER_REQUEST",
            )
        s3 = boto3.client("s3", region_name=region)
        s3.create_bucket(Bucket="autobridge-local", CreateBucketConfiguration={"LocationConstraint": region})  # fmt: skip
        s3.put_object(Bucket="autobridge-local", Key="uploads/doc_e/source.xlsx", Body=path.read_bytes())  # fmt: skip
        jobs_table().put_item(
            Item={
                "jobId": "job_eval",
                "type": "integration",
                "status": "queued",
                "doc": {"docKey": "doc_e", "fileName": "gimac_core.xlsx", "docType": "excel"},
                "wanted": sorted(CORE),
                "connection": CONNECTION,
                "createdAt": datetime.now(UTC).isoformat(),
                "reviewLeft": 0,
            }
        )
        out = run_pipeline({"jobId": "job_eval", "entry": "full", "fault": None})
        job = get_job("job_eval")
        points = ddb_resource(region_name=region).Table("autobridge_job_points").scan()["Items"]
    assert out["ok"] and out["passed"], job.get("error") or job.get("result")
    assert job["status"] == "review" and job["result"]["summary"] == "24항목 통과"
    assert {p["pointId"] for p in points} >= CORE
