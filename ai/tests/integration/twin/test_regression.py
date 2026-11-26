"""정기 시험 핸들러 — 등록부 최신 버전마다 시나리오 · 고장 시험 → autobridge_regression (moto)."""

import json
from datetime import UTC, datetime

import boto3
import pytest
from moto import mock_aws
from tests.support import ddb_resource

from autobridge_ai.twin.regression import handle_regression, registered_profiles

REGION = "ap-northeast-2"


def _table(ddb, name, pk, sk, sk_type):
    return ddb.create_table(
        TableName=name,
        KeySchema=[
            {"AttributeName": pk, "KeyType": "HASH"},
            {"AttributeName": sk, "KeyType": "RANGE"},
        ],
        AttributeDefinitions=[
            {"AttributeName": pk, "AttributeType": "S"},
            {"AttributeName": sk, "AttributeType": sk_type},
        ],
        BillingMode="PAY_PER_REQUEST",
    )


@pytest.fixture
def aws(clean_env):
    for key in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"):
        clean_env.setenv(key, "testing")
    with mock_aws():
        ddb = ddb_resource(region_name=REGION)
        s3 = boto3.client("s3", region_name=REGION)
        s3.create_bucket(
            Bucket="autobridge-local", CreateBucketConfiguration={"LocationConstraint": REGION}
        )
        yield {
            "registry": _table(ddb, "autobridge_registry", "profileId", "version", "N"),
            "regression": _table(ddb, "autobridge_regression", "site", "ts", "S"),
            "s3": s3,
        }


def _register(aws, pid, version, doc):
    key = f"profiles/{pid}/v{version}/profile.json"
    aws["s3"].put_object(Bucket="autobridge-local", Key=key, Body=json.dumps(doc).encode())
    aws["registry"].put_item(Item={"profileId": pid, "version": version, "s3Key": key})


def test_regression_run_written_with_failed_profiles(aws, core_profile, fast_twin):
    broken = {**core_profile, "points": core_profile["points"][:2]}  # 핵심 값이 빠진 버전
    _register(aws, "gimac1000", 1, broken)
    _register(aws, "gimac1000", 2, core_profile)  # 최신 버전만 시험
    _register(aws, "old_meter", 1, broken)
    loaded = registered_profiles(aws["registry"], aws["s3"], "autobridge-local")
    assert [(pid, v) for pid, v, _ in loaded] == [("gimac1000", 2), ("old_meter", 1)]
    now = datetime(2026, 11, 21, 6, 0, tzinfo=UTC)
    out = handle_regression(
        {"entry": "regression", "site": "main"},
        load_profiles=lambda: loaded,
        tbl=aws["regression"],
        now=now,
    )
    assert (out["passRate"], out["failed"], out["ts"]) == (
        0.5,
        ["old_meter"],
        "2026-11-21T06:00:00.000Z",
    )
    ok = out["profiles"][0]
    assert ok["ok"] and ok["detection"] == {"caught": 5, "total": 5} and ok["tests"]["total"] == 12
    (item,) = aws["regression"].scan()["Items"]
    assert {k: item[k] for k in ("site", "ts", "failed")} == {
        "site": "main",
        "ts": out["ts"],
        "failed": ["old_meter"],
    }
    assert float(item["passRate"]) == 0.5 and int(item["ttl"]) == int(now.timestamp()) + 30 * 86400


def test_regression_rejects_other_entry_and_handles_empty_registry(aws):
    with pytest.raises(ValueError, match="regression"):
        handle_regression({"entry": "full"}, load_profiles=list, tbl=aws["regression"])
    out = handle_regression({}, load_profiles=list, tbl=aws["regression"])
    assert (out["site"], out["passRate"], out["failed"]) == ("main", 1.0, [])
