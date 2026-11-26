"""Validate the five source contracts and the examples shipped with them."""

from __future__ import annotations

import copy
import json
import re
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker

CONTRACTS = Path(__file__).resolve().parents[2] / "docs" / "contracts"
FILES = {
    "openapi.public.json",
    "openapi.internal.json",
    "messages.schema.json",
    "examples.json",
    "dynamodb-tables.json",
    "control-allowlist.cases.json",
}


class ContractError(Exception):
    """계약 파일끼리 맞지 않음 — 무엇이 어긋났는지를 메시지에 담는다."""


def require(ok: object, *detail: object) -> None:
    """assert 대신 — `python -O`에서도 검사가 빠지지 않게."""
    if not ok:
        raise ContractError(" · ".join(map(str, detail)) or "계약 검사 실패")


def load(name: str) -> dict:
    return json.loads((CONTRACTS / name).read_text(encoding="utf-8"))


def json_schema_from_openapi(value):
    if isinstance(value, list):
        return [json_schema_from_openapi(item) for item in value]
    if not isinstance(value, dict):
        return value
    result = {
        key: json_schema_from_openapi(item) for key, item in value.items() if key != "nullable"
    }
    if value.get("nullable"):
        result["type"] = [result.get("type", "string"), "null"]
    return result


def validate_api(name: str, examples: dict, expected_ids: set[str]) -> None:
    spec = load(name)
    require(spec["openapi"].startswith("3.0."), name)
    operations = {
        operation["operationId"]: (path, operation)
        for path, methods in spec["paths"].items()
        for operation in methods.values()
    }
    require(sum(len(methods) for methods in spec["paths"].values()) == len(expected_ids), name)
    require(set(operations) == expected_ids, name, set(operations) ^ expected_ids)
    require(set(examples) == expected_ids, name, "examples mismatch")
    schemas = spec["components"]["schemas"]
    for operation_id, (path, operation) in operations.items():
        path_params = {
            param["name"] for param in operation.get("parameters", []) if param["in"] == "path"
        }
        require(path_params == set(re.findall(r"\{([^}]+)\}", path)), operation_id, "path params")
        require(operation["responses"], operation_id, "no responses")
        for kind, payload in examples[operation_id].items():
            if kind == "request":
                media = operation["requestBody"]["content"]["application/json"]
            else:
                media = next(
                    content
                    for response in operation["responses"].values()
                    for content in response.get("content", {}).values()
                    if "example" in content
                )
            schema_name = media["schema"]["$ref"].rsplit("/", 1)[-1]
            require(schema_name in schemas, schema_name)
            converted = json_schema_from_openapi(copy.deepcopy(schemas[schema_name]))
            Draft202012Validator(converted, format_checker=FormatChecker()).validate(payload)


def main() -> None:
    found = {path.name for path in CONTRACTS.glob("*.json")}
    require(found == FILES, "계약 파일", found ^ FILES)
    examples = load("examples.json")
    validate_api(
        "openapi.public.json",
        examples["public"],
        {
            *(f"A{i}" for i in range(1, 8)),
            *(f"B{i}" for i in range(1, 5)),
            *(f"C{i}" for i in range(1, 8)),
            *(f"D{i}" for i in range(1, 3)),
            *(f"E{i}" for i in range(1, 8)),
            *(f"F{i}" for i in range(1, 5)),
            *(f"G{i}" for i in range(1, 3)),
        },
    )
    validate_api("openapi.internal.json", examples["internal"], {f"I{i}" for i in range(1, 9)})
    public = load("openapi.public.json")
    Draft202012Validator(
        json_schema_from_openapi(public["components"]["schemas"]["Problem"]),
        format_checker=FormatChecker(),
    ).validate(examples["problem"])
    internal = load("openapi.internal.json")
    version = public["info"]["version"]
    require(re.fullmatch(r"\d+\.\d+\.\d+", version), "info.version", version)
    require(internal["info"]["version"] == version, "openapi.internal.json info.version", version)
    require(
        examples["internal"]["I8"]["response"]["contract"] == version,
        "examples I8 contract",
        version,
    )
    messages = load("messages.schema.json")
    Draft202012Validator.check_schema(messages)
    require(
        messages["$comment"].startswith(f"계약 판 {version} "),
        "messages.schema.json $comment",
        version,
    )
    require(set(messages["$defs"]) == set(examples["messages"]), "messages $defs ↔ examples")
    require(
        len(messages["$defs"]) == 8, "messages $defs", len(messages["$defs"])
    )  # 메시지 7 + ProfileDoc
    require("ProfileDoc" in messages["$defs"], "messages $defs에 ProfileDoc 없음")
    for name, value in examples["messages"].items():
        Draft202012Validator(messages["$defs"][name], format_checker=FormatChecker()).validate(
            value
        )
    table_doc = load("dynamodb-tables.json")
    require(table_doc["version"] == version, "dynamodb-tables.json version", version)
    tables = table_doc["tables"]
    require(len(tables) == 16 and len({table["name"] for table in tables}) == 16, "테이블 16개")
    for table in tables:
        require(table["partitionKey"] in table["keyTypes"], table["name"])
        if table["sortKey"] is not None:
            require(table["sortKey"] in table["keyTypes"], table["name"])
        for gsi in table["globalSecondaryIndexes"]:
            require(gsi["partitionKey"] in table["keyTypes"], table["name"])
            if gsi["sortKey"] is not None:
                require(gsi["sortKey"] in table["keyTypes"], table["name"])
    print(
        f"Contracts valid ({version}): 33 public APIs, 8 internal APIs, 7 messages + ProfileDoc, 16 tables"
    )


if __name__ == "__main__":
    main()
