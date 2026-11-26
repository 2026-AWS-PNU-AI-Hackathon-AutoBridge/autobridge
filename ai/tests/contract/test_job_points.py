"""autobridge_job_points — 표준화 결과가 계약 Point 스키마를 통과하고, 키가 계약과 같음."""

import json

import jsonschema
import pytest

from autobridge_ai.core.dictionary import get_dictionary
from autobridge_ai.core.standardize import UNMAPPED, standardize
from autobridge_ai.store.dynamodb import JOB_POINTS_KEY, job_point_attrs

pytestmark = pytest.mark.contract


@pytest.fixture(scope="module")
def point_schema(load_contract) -> dict:
    root = load_contract("messages.schema.json")
    ref = "#/$defs/ProfileDoc/properties/points/items"
    return {"$schema": root["$schema"], "$defs": root["$defs"], "$ref": ref}


class FirstChoice:
    """보기의 첫 후보를 고르는 가짜 Bedrock (첫 줄은 unmapped)."""

    def converse(self, **kw):
        text = kw["messages"][0]["content"][0]["text"]
        rows = json.loads(text.split("<document>\n", 1)[1].split("\n</document>", 1)[0])
        choices = [
            {"row": r["row"], "pointId": UNMAPPED if i == 0 else r["candidates"][0]["pointId"]}
            for i, r in enumerate(rows)
        ]
        body = json.dumps({"choices": choices})
        return {"output": {"message": {"content": [{"text": body}]}}, "stopReason": "end_turn"}


def test_standardized_points_match_point_schema(point_schema, gimac_rows):
    got = standardize(gimac_rows, requested=get_dictionary().required, client=FirstChoice())
    assert len(got.points) == 40
    validator = jsonschema.Draft202012Validator(point_schema)
    for p in got.points:
        validator.validate(p.model_dump(by_alias=True, mode="json"))
    assert {p.kind for p in got.points} == {"requested", "recommended", "unclassified"}


def test_job_points_key_matches_contract(load_contract):
    spec = next(
        t
        for t in load_contract("dynamodb-tables.json")["tables"]
        if t["name"] == "autobridge_job_points"
    )
    assert (spec["partitionKey"], spec["sortKey"]) == JOB_POINTS_KEY
    assert spec["keyTypes"] == dict.fromkeys(JOB_POINTS_KEY, "S")


def test_ai_columns_exclude_spring_columns(gimac_rows):
    p = standardize(gimac_rows[:1], client=FirstChoice()).points[0]
    attrs = job_point_attrs(p)
    assert not {"reviewStatus", "reviewNote", "editedChanges", *JOB_POINTS_KEY} & set(attrs)
