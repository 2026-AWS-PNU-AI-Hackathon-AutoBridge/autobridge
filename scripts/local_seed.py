# /// script
# requires-python = ">=3.13"
# dependencies = ["boto3>=1.40,<2"]
# ///
"""로컬 통합용 시드 — docs/contracts/dynamodb-tables.json의 테이블 16개 · 버킷을 만든다 (이미 있으면 건너뜀).

    python scripts/local_seed.py                          # 테이블 · 버킷 (compose seed 서비스, scripts/dev.sh)
    python scripts/local_seed.py --fixture-demo           # + Bedrock이 없을 때만: 데모 설비 2대를 저장소 fixture 프로파일로
    python scripts/local_seed.py --fixture-demo --shadows # 게이트웨이가 뜬 뒤 그 데모 설비의 config Shadow desired

데모 설비(dev_demo_meter_1 · _2)는 보통 scripts/local_demo.py가 실제 매뉴얼을 실제 파이프라인으로 연동 · 승인해서
만든다(수리 Agent가 그 매뉴얼을 근거로 읽음). AWS 자격 증명이 없어 그렇게 못 할 때만 --fixture-demo가
ai/tests/fixtures/profile_gimac1000.json(같은 매뉴얼을 예전에 읽은 결과)으로 설비만 만든다 — 연결된 연동 작업 ·
매뉴얼이 없으므로 수리 Agent는 근거 쪽을 읽지 못한다(dev.sh가 안내). 접속 주소만 가상 미터로 바꾼다.
호스트에서 직접: AUTOBRIDGE_DYNAMODB_ENDPOINT=http://localhost:8001 AUTOBRIDGE_S3_ENDPOINT=http://localhost:9000
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

import boto3

ROOT = (
    Path(__file__).resolve().parent.parent
)  # 컨테이너(/seed.py)에서도 됨 — 거기서는 DEMO_PROFILE · CONTRACTS_DIR를 줌
CONTRACTS = (
    Path(os.environ["CONTRACTS_DIR"])
    if "CONTRACTS_DIR" in os.environ
    else ROOT / "docs" / "contracts"
)
FIXTURE = Path(os.environ.get("DEMO_PROFILE", ROOT / "ai/tests/fixtures/profile_gimac1000.json"))
REGION = os.environ.get("AWS_REGION", "ap-northeast-2")
DDB = os.environ.get("AUTOBRIDGE_DYNAMODB_ENDPOINT", "http://localhost:8001")
S3 = os.environ.get("AUTOBRIDGE_S3_ENDPOINT", "http://localhost:9000")
BUCKET = os.environ.get("AUTOBRIDGE_BUCKET", "autobridge-local")
PREFIX = os.environ.get("AUTOBRIDGE_TABLE_PREFIX", "autobridge_")
# 로컬 저장소(DynamoDB Local · SeaweedFS)는 아무 키나 받음 — 이 컴퓨터의 실제 AWS 자격 증명을 쓰지 않게 고정
LOCAL_KEYS = {"aws_access_key_id": "local", "aws_secret_access_key": "local"}
SITE = os.environ.get("AUTOBRIDGE_SITE", "main")
EDGE = os.environ.get("AUTOBRIDGE_EDGE_URL", "http://localhost:8090")
TOKEN = os.environ.get("AUTOBRIDGE_INTERNAL_TOKEN", "local-dev-token")
METER_HOST = os.environ.get("AUTOBRIDGE_METER_HOST", "127.0.0.1")
METER_PORT = int(os.environ.get("AUTOBRIDGE_METER_PORT", "5020"))
DEMO = [  # (deviceId, 이름, 층) — 가상 미터 하나를 두 설비가 함께 읽음
    ("dev_demo_meter_1", "데모 · 1층 분전반 전력미터", "1F"),
    ("dev_demo_meter_2", "데모 · 2층 분전반 전력미터", "2F"),
]


def _str(value) -> dict:
    """DynamoDB 글자 값 {"S": …}."""
    return {"S": str(value)}


def _num(value) -> dict:
    """DynamoDB 숫자 값 {"N": …}."""
    return {"N": str(value)}


def wait(fn, what: str, tries: int = 60) -> None:
    for _ in range(tries):
        try:
            fn()
            return
        except Exception:  # 저장소가 아직 안 뜸
            time.sleep(1)
    raise SystemExit(f"{what}에 연결하지 못했습니다")


def key_schema(pk: str, sk: str | None) -> list[dict]:
    keys = [{"AttributeName": pk, "KeyType": "HASH"}]
    if sk:
        keys.append({"AttributeName": sk, "KeyType": "RANGE"})
    return keys


def demo_connection() -> dict:
    """데모 설비가 읽는 가상 미터 접속 (계약 Connection)."""
    return {
        "transport": "modbus_tcp",
        "host": METER_HOST,
        "port": METER_PORT,
        "slaveId": 1,
        "baud": None,
        "parity": None,
        "deviceInstance": None,
        "pollMs": 2000,
    }


def demo_profile() -> dict:
    profile = json.loads(FIXTURE.read_text(encoding="utf-8"))
    profile["connection"] |= {"host": METER_HOST, "port": METER_PORT, "slaveId": 1, "pollMs": 2000}
    return profile


def stores():
    ddb = boto3.client("dynamodb", endpoint_url=DDB, region_name=REGION, **LOCAL_KEYS)
    s3 = boto3.client("s3", endpoint_url=S3, region_name=REGION, **LOCAL_KEYS)
    return ddb, s3


def register_demo(
    device_id: str,
    name: str,
    floor: str,
    profile_id: str,
    version: int,
    vendor: str,
    model: str,
    *,
    now: datetime,
) -> None:
    """승인된 등록부 프로파일로 데모 설비 하나를 등록(있으면 프로파일만 바꿈) · config Shadow desired.
    F4(등록부에서 설비 추가)와 같은 결과이고 deviceId만 고정한다 (local_demo.py의 2번 설비)."""
    ddb, _ = stores()
    item = {
        "deviceId": _str(device_id),
        "name": _str(name),
        "site": _str(SITE),
        "floor": _str(floor),
        "vendor": _str(vendor),
        "model": _str(model),
        "transport": _str("modbus_tcp"),
        "profileId": _str(profile_id),
        "profileVersion": _num(version),
        "fromCache": {"BOOL": False},
        "createdAt": _str(now.isoformat().replace("+00:00", "Z")),
    }
    if not put_new(ddb, PREFIX + "devices", item, "deviceId"):
        ddb.update_item(
            TableName=PREFIX + "devices",
            Key={"deviceId": _str(device_id)},
            UpdateExpression="SET profileId = :p, profileVersion = :v, vendor = :ve, model = :m",
            ExpressionAttributeValues={
                ":p": _str(profile_id),
                ":v": _num(version),
                ":ve": _str(vendor),
                ":m": _str(model),
            },
        )
    desired = {
        "profileId": profile_id,
        "profileVersion": version,
        "s3Key": f"profiles/{profile_id}/v{version}/profile.json",
        "connection": demo_connection(),
    }
    put_shadow(device_id, desired)


def profile_key(profile: dict) -> str:
    return f"profiles/{profile['profileId']}/v{profile['version']}/profile.json"


def seed_demo(ddb, s3) -> None:
    """등록부 프로파일(S3 · autobridge_registry) · 설비(autobridge_devices) — 이미 있으면 그대로."""
    profile = demo_profile()
    key = profile_key(profile)
    s3.put_object(
        Bucket=BUCKET,
        Key=key,
        Body=json.dumps(profile, ensure_ascii=False).encode(),
        ContentType="application/json",
        Metadata={"job-id": "seed"},
    )
    item = {
        "profileId": _str(profile["profileId"]),
        "version": _num(profile["version"]),
        "createdAt": _str(profile["createdAt"]),
        "createdBy": _str("local-seed"),
        "reason": _str("approved"),
        "pointsCount": _num(len(profile["points"])),
        "vendor": _str(profile["device"]["vendor"]),
        "model": _str(profile["device"]["model"]),
        "docVersion": _str(profile["device"]["docVersion"]),
        "s3Key": _str(key),
        "docHash": _str(profile["sourceDocHash"]),
    }
    put_new(ddb, PREFIX + "registry", item, "profileId")
    for device_id, name, floor in DEMO:
        device = {
            "deviceId": _str(device_id),
            "name": _str(name),
            "site": _str(SITE),
            "floor": _str(floor),
            "vendor": _str(profile["device"]["vendor"]),
            "model": _str(profile["device"]["model"]),
            "transport": _str("modbus_tcp"),
            "profileId": _str(profile["profileId"]),
            "profileVersion": _num(profile["version"]),
            "fromCache": {"BOOL": False},
            "createdAt": _str(datetime.now(UTC).isoformat().replace("+00:00", "Z")),
        }
        if put_new(ddb, PREFIX + "devices", device, "deviceId"):
            print("데모 설비", device_id)


def put_new(ddb, table: str, item: dict, key: str) -> bool:
    try:
        ddb.put_item(TableName=table, Item=item, ConditionExpression=f"attribute_not_exists({key})")
        return True
    except ddb.exceptions.ConditionalCheckFailedException:
        return False


def put_shadow(device_id: str, desired: dict, wait_s: int = 60) -> None:
    """config Shadow desired (B3 승인 6단계와 같은 모양) — 게이트웨이 /local/shadow."""
    body = json.dumps({"state": {"desired": desired}}).encode()
    url = f"{EDGE.rstrip('/')}/local/shadow?thingName=autobridge-{device_id}&name=config"
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={"Content-Type": "application/json", "X-Internal-Token": TOKEN},
    )
    wait(lambda: urllib.request.urlopen(req, timeout=3).close(), f"게이트웨이({EDGE})", wait_s)
    print("config Shadow", device_id)


def seed_shadows() -> None:
    """--fixture-demo 데모 설비마다 config Shadow desired."""
    profile = demo_profile()
    desired = {
        "profileId": profile["profileId"],
        "profileVersion": profile["version"],
        "s3Key": profile_key(profile),
        "connection": profile["connection"],
    }
    for device_id, _, _ in DEMO:
        put_shadow(device_id, desired)


def main() -> None:
    if "--shadows" in sys.argv:
        if "--fixture-demo" in sys.argv:
            seed_shadows()
        return
    spec = json.loads((CONTRACTS / "dynamodb-tables.json").read_text(encoding="utf-8"))
    ddb = boto3.client("dynamodb", endpoint_url=DDB, region_name=REGION, **LOCAL_KEYS)
    wait(ddb.list_tables, "DynamoDB")
    existing = set(ddb.list_tables()["TableNames"])
    for t in spec["tables"]:
        name = PREFIX + t["name"].removeprefix(spec.get("tablePrefix", "autobridge_"))
        if name in existing:
            continue
        args = {
            "TableName": name,
            "KeySchema": key_schema(t["partitionKey"], t.get("sortKey")),
            "AttributeDefinitions": [
                {"AttributeName": k, "AttributeType": v} for k, v in t["keyTypes"].items()
            ],
            "BillingMode": "PAY_PER_REQUEST",
        }
        gsis = t.get("globalSecondaryIndexes") or []
        if gsis:
            args["GlobalSecondaryIndexes"] = [
                {
                    "IndexName": g["name"],
                    "KeySchema": key_schema(g["partitionKey"], g.get("sortKey")),
                    "Projection": {"ProjectionType": "ALL"},
                }
                for g in gsis
            ]
        ddb.create_table(**args)
        if t.get("ttlAttribute"):
            ddb.update_time_to_live(
                TableName=name,
                TimeToLiveSpecification={"Enabled": True, "AttributeName": t["ttlAttribute"]},
            )
        print("테이블", name)

    s3 = boto3.client(
        "s3",
        endpoint_url=S3,
        region_name=REGION,
        **LOCAL_KEYS,
    )
    wait(s3.list_buckets, "S3 호환 저장소")
    if BUCKET not in {b["Name"] for b in s3.list_buckets()["Buckets"]}:
        s3.create_bucket(Bucket=BUCKET)
        print("버킷", BUCKET)
    if "--fixture-demo" in sys.argv and FIXTURE.is_file():
        seed_demo(ddb, s3)
    print("시드 끝")


if __name__ == "__main__":
    main()
