"""ProfileDoc — GIMAC 40줄 fixture가 messages.schema.json의 ProfileDoc을 통과 (uv run pytest -m contract)."""

import jsonschema
import pytest

from autobridge_ai.contracts.message_models import ProfileDoc
from autobridge_ai.core.validate import validate_profile

pytestmark = pytest.mark.contract


@pytest.fixture(scope="module")
def profile_schema(load_contract) -> dict:
    root = load_contract("messages.schema.json")
    return {"$schema": root["$schema"], "$defs": root["$defs"], "$ref": "#/$defs/ProfileDoc"}


def test_gimac_fixture_matches_schema(profile_schema, gimac_profile):
    jsonschema.Draft202012Validator(profile_schema).validate(gimac_profile)
    doc = ProfileDoc.model_validate(gimac_profile)
    # v1.1 선택 칸 requires는 fixture에 없음 — 넣지 않은 칸은 비교에서 뺌
    assert doc.model_dump(by_alias=True, mode="json", exclude_unset=True) == gimac_profile
    assert len(doc.points) == 40


@pytest.mark.parametrize("requires", ["omitted", None, {"model": "EX"}])
def test_requires_round_trip(profile_schema, gimac_profile, requires):
    """v1.1 지원 조건 requires — 생략 · null · 모델 조건이 스키마를 통과하고 그대로 보존됨."""
    point = gimac_profile["points"][22]  # energy_active_export (EX Model만 지원)
    point.pop("requires", None)
    if requires != "omitted":
        point["requires"] = requires
    jsonschema.Draft202012Validator(profile_schema).validate(gimac_profile)
    doc = ProfileDoc.model_validate(gimac_profile)
    assert doc.model_dump(by_alias=True, mode="json", exclude_unset=True) == gimac_profile
    got = doc.points[22].requires
    assert (got.model if got else None) == (
        requires["model"] if isinstance(requires, dict) else None
    )
    assert ("requires" in doc.points[22].model_dump(by_alias=True, exclude_unset=True)) is (
        requires != "omitted"
    )


def test_schema_rejects_missing_field(profile_schema, gimac_profile):
    del gimac_profile["points"][0]["evidence"]
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.Draft202012Validator(profile_schema).validate(gimac_profile)


def test_contract_example_point_passes_point_rules(load_contract, gimac_pages):
    """계약 예시(누적 전력량 1줄, 근거를 …로 줄임)는 포인트 규칙을 통과 — 필수 4개 값만 빠짐."""
    doc = ProfileDoc.model_validate(load_contract("examples.json")["messages"]["ProfileDoc"])
    assert {i.code for i in validate_profile(doc, gimac_pages)} == {"REQUIRED"}


def test_generated_draft_matches_schema(profile_schema, gimac_profile, gimac_pages):
    from autobridge_ai.core.generate import generate_profile

    d = ProfileDoc.model_validate(gimac_profile)
    draft = generate_profile(
        d.points,
        profile_id=d.profile_id,
        source_doc_hash=d.source_doc_hash,
        device=d.device,
        connection=d.connection,
        pages=gimac_pages,
    )
    jsonschema.Draft202012Validator(profile_schema).validate(
        draft.profile.model_dump(by_alias=True, mode="json")
    )
    assert draft.issues == []
