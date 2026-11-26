"""validate_profile 성질 — 어느 포인트를 어떻게 망가뜨려도 해당 검사가 잡는다 (Hypothesis)."""

import copy
import json
from pathlib import Path

from hypothesis import given
from hypothesis import strategies as st

from autobridge_ai.contracts.message_models import ProfileDoc
from autobridge_ai.core.validate import TYPE_COUNT, evidence_in_page, validate_profile

GIMAC_PROFILE = Path(__file__).parents[1] / "fixtures/profile_gimac1000.json"
BASE = json.loads(GIMAC_PROFILE.read_text(encoding="utf-8"))
N = len(BASE["points"])


PAGES = {
    n: "\n".join(p["evidence"]["text"] for p in BASE["points"] if p["evidence"]["page"] == n)
    for n in {p["evidence"]["page"] for p in BASE["points"]}
}


def codes(doc: dict) -> set[str]:
    return {i.code for i in validate_profile(ProfileDoc.model_validate(doc), PAGES)}


@given(i=st.integers(0, N - 1), shift=st.integers(-3, 3).filter(bool))
def test_address_shift_is_caught(i, shift):
    doc = copy.deepcopy(BASE)
    src = doc["points"][i]["source"]
    src["address"] = max(0, src["address"] + shift)
    if src["address"] != BASE["points"][i]["source"]["address"]:
        assert "REGISTER_ADDRESS" in codes(doc)


@given(i=st.integers(0, N - 1), count=st.integers(0, 6))
def test_wrong_count_is_caught(i, count):
    doc = copy.deepcopy(BASE)
    src = doc["points"][i]["source"]
    src["count"] = count
    if count != TYPE_COUNT[src["type"]]:
        assert "COUNT" in codes(doc)


@given(i=st.integers(0, N - 1), j=st.integers(0, N - 1))
def test_same_address_overlaps(i, j):
    doc = copy.deepcopy(BASE)
    if i != j:
        doc["points"][j]["source"]["address"] = doc["points"][i]["source"]["address"]
        assert "OVERLAP" in codes(doc)


@given(
    st.lists(st.text(alphabet="가나다ABC0123 ~.", min_size=1, max_size=8), min_size=1, max_size=5)
)
def test_evidence_fragments_in_order_are_found(parts):
    page = "머리말\n" + " ".join(parts) + "\n꼬리"
    assert evidence_in_page(" … ".join(parts), page) == any(p.strip() for p in parts)
