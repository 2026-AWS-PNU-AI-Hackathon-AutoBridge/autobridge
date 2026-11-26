import jsonschema
import pytest
from moto import mock_aws
from tests.support import EnvSettings


def extra_fields(schema: dict, value, path: str = "") -> list[str]:
    """스키마 properties에 없는 칸 (계약: 계약에 없는 칸을 만들지 않음). 스키마가 막지 않아 따로 봅니다."""
    if isinstance(value, dict) and "properties" in schema:
        props = schema["properties"]
        return [f"{path}.{k}" for k in value if k not in props] + [
            e
            for k, v in value.items()
            if k in props
            for e in extra_fields(props[k], v, f"{path}.{k}")
        ]
    if isinstance(value, list) and "items" in schema:
        return [
            e for i, v in enumerate(value) for e in extra_fields(schema["items"], v, f"{path}[{i}]")
        ]
    return []


@pytest.fixture(scope="session")
def message_validator(load_contract):
    """messages.schema.json의 $defs 하나로 검사하는 Draft 2020-12 검사기 (이름 → 검사기)."""
    root = load_contract("messages.schema.json")

    def make(name: str) -> jsonschema.Draft202012Validator:
        schema = {"$schema": root["$schema"], "$defs": root["$defs"], "$ref": f"#/$defs/{name}"}
        return jsonschema.Draft202012Validator(schema)

    return make


@pytest.fixture(scope="session")
def check_message(load_contract, message_validator):
    """코드가 만든 메시지 → 스키마 통과 + 계약 밖 칸 없음."""
    defs = load_contract("messages.schema.json")["$defs"]

    def check(name: str, payload: dict) -> None:
        message_validator(name).validate(payload)
        assert extra_fields(defs[name], payload) == [], f"{name} 계약 밖 칸"

    return check


def _create_table(dynamodb, spec: dict):
    """계약 정의 그대로 표를 만듦 (키 · 키 형식 · GSI · ttl)."""

    def keys(d: dict) -> list[dict]:
        out = [{"AttributeName": d["partitionKey"], "KeyType": "HASH"}]
        return out + ([{"AttributeName": d["sortKey"], "KeyType": "RANGE"}] if d["sortKey"] else [])

    gsis = [
        {"IndexName": g["name"], "KeySchema": keys(g), "Projection": {"ProjectionType": "ALL"}}
        for g in spec["globalSecondaryIndexes"]
    ]
    table = dynamodb.create_table(
        TableName=spec["name"],
        KeySchema=keys(spec),
        AttributeDefinitions=[
            {"AttributeName": k, "AttributeType": t} for k, t in spec["keyTypes"].items()
        ],
        BillingMode="PAY_PER_REQUEST",
        **({"GlobalSecondaryIndexes": gsis} if gsis else {}),
    )
    if spec["ttlAttribute"]:
        dynamodb.meta.client.update_time_to_live(
            TableName=spec["name"],
            TimeToLiveSpecification={"Enabled": True, "AttributeName": spec["ttlAttribute"]},
        )
    return table


@pytest.fixture(scope="session")
def make_table():
    """moto 안에서 dynamodb-tables.json 표 정의 하나로 표를 만드는 함수."""
    return _create_table


@pytest.fixture
def aws_settings(clean_env):
    """moto 안의 Settings (가짜 자격 증명 — 실제 AWS를 부르지 않음)."""
    for key in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"):
        clean_env.setenv(key, "testing")
    with mock_aws():
        yield EnvSettings()
