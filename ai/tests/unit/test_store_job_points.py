from decimal import Decimal

import boto3
import pytest
from moto import mock_aws

from autobridge_ai.contracts.message_models import ProfileDoc
from autobridge_ai.core.parse_pdf import RowCheck, TableRow
from autobridge_ai.store.dynamodb import JOB_POINTS_KEY, job_points_table, put_job_points

SPRING = {"reviewStatus": "ok", "reviewNote": "확인함", "editedChanges": {"unit": "V"}}


@pytest.fixture
def table(clean_env):
    clean_env.setenv("AWS_DEFAULT_REGION", "ap-northeast-2")
    pk, sk = JOB_POINTS_KEY  # 계약과 같은지는 tests/contract/test_job_points.py
    with mock_aws():
        boto3.client("dynamodb", region_name="ap-northeast-2").create_table(
            TableName="autobridge_job_points",
            KeySchema=[
                {"AttributeName": pk, "KeyType": "HASH"},
                {"AttributeName": sk, "KeyType": "RANGE"},
            ],
            AttributeDefinitions=[{"AttributeName": k, "AttributeType": "S"} for k in (pk, sk)],
            BillingMode="PAY_PER_REQUEST",
        )
        yield job_points_table()


def test_create_then_update_only_ai_columns(table, gimac_profile):
    points = ProfileDoc.model_validate(gimac_profile).points[:2]
    code = TableRow(page=1, row=20, register="30001", name="평균 전압", unit="V")
    check = RowCheck(
        page=1, row=20, register="30001", code_read=code, ai_read=None, mismatches=["ai_missing"]
    )
    assert put_job_points("job_1", points, reads={"volt_avg": check}, doc_key="doc_1") == 2
    key = {"jobId": "job_1", "pointId": "volt_avg"}
    item = table.get_item(Key=key)["Item"]
    assert item["reviewStatus"] == "pending"  # 만들 때의 처음 값
    assert item["source"]["address"] == 0 and item["range"] == [Decimal("0.0"), Decimal("999900.0")]
    assert item["codeRead"]["register"] == "30001" and item["aiRead"] is None
    assert item["pageImageKey"] == "pages/doc_1/p1.png"
    assert item["transform"]["inputs"]["giga"]["address"] == 530

    # Spring이 검토 칸을 쓴 뒤 AI가 다시 쓰면 → 매핑 칸만 바뀌고 검토 칸은 그대로
    table.update_item(
        Key=key,
        UpdateExpression="SET reviewStatus = :s, reviewNote = :n, editedChanges = :e",
        ExpressionAttributeValues={":s": "ok", ":n": "확인함", ":e": {"unit": "V"}},
    )
    changed = points[0].model_copy(update={"confidence": "review"})
    put_job_points("job_1", [changed])
    item = table.get_item(Key=key)["Item"]
    assert item["confidence"] == "review"
    assert {k: item[k] for k in SPRING} == SPRING
    assert item["codeRead"]["register"] == "30001"  # 이번에 주지 않은 AI 칸은 남음
    assert len(table.scan()["Items"]) == 2
