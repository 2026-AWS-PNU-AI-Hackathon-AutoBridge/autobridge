"""실제 Bedrock(해석 모델 = Sonnet)으로 표준화하고 GIMAC 40줄 fixture와 일치율을 잽니다. AWS 자격 증명 필요."""

import collections
import json
import os
from pathlib import Path

import pytest

from autobridge_ai.contracts.message_models import ProfileDoc
from autobridge_ai.core.dictionary import get_dictionary
from autobridge_ai.core.generate import generate_profile
from autobridge_ai.core.standardize import standardize

pytestmark = pytest.mark.eval
GIMAC = os.environ.get("AUTOBRIDGE_GIMAC_PDF", "")


def agreement(points, gimac_profile) -> dict:
    """번호별로 fixture와 pointId · kind · confidence가 같은 비율."""
    want = {p["source"]["register"]: p for p in gimac_profile["points"]}
    got = {p.source.register_: p for p in points if p.source.register_ in want}
    diffs = [
        {"register": r, "want": w["pointId"], "got": got[r].point_id if r in got else None}
        for r, w in want.items()
        if r not in got or got[r].point_id != w["pointId"]
    ]
    same = lambda k, f: sum(r in got and getattr(got[r], f) == w[k] for r, w in want.items())  # noqa: E731
    return {
        "total": len(want),
        "pointId": len(want) - len(diffs),
        "kind": same("kind", "kind"),
        "confidence": same("confidence", "confidence"),
        "rate": round((len(want) - len(diffs)) / len(want), 3),
        "diffs": diffs,
    }


def test_fixture_rows_match_fixture(gimac_rows, gimac_profile, gimac_pages):
    got = standardize(gimac_rows, requested=get_dictionary().required)
    score = agreement(got.points, gimac_profile)
    print(json.dumps(score | {"aiFailed": got.ai_failed}, ensure_ascii=False))
    assert not got.ai_failed
    assert score["pointId"] >= 38  # 95% 이상
    d = ProfileDoc.model_validate(gimac_profile)
    draft = generate_profile(
        got.points,
        profile_id=d.profile_id,
        source_doc_hash=d.source_doc_hash,
        device=d.device,
        connection=d.connection,
        pages=gimac_pages,
    )
    print(json.dumps(collections.Counter(i.code for i in draft.issues)))
    if score["pointId"] == score["total"]:
        assert draft.issues == []


@pytest.mark.skipif(not GIMAC or not Path(GIMAC).is_file(), reason="AUTOBRIDGE_GIMAC_PDF 없음")
def test_gimac_pdf_read_then_standardize(gimac_profile):
    from autobridge_ai.core.inspect import inspect_document
    from autobridge_ai.core.parse_pdf import page_assets, parse_pdf_manual

    parsed = parse_pdf_manual(GIMAC, inspect_document(GIMAC).page_groups)
    got = standardize(parsed.rows, requested=get_dictionary().required)
    score = agreement(got.points, gimac_profile)
    mapped = [p for p in got.points if p.kind != "unclassified"]
    pages = {n: text for n, _, text in page_assets(GIMAC)}
    d = ProfileDoc.model_validate(gimac_profile)
    draft = generate_profile(
        got.points,
        profile_id=d.profile_id,
        source_doc_hash=d.source_doc_hash,
        device=d.device,
        connection=d.connection,
        pages=pages,
    )
    issues = collections.Counter(f"{i.code}:{i.level}" for i in draft.issues)
    summary = {"rows": len(parsed.rows), "points": len(got.points), "mapped": len(mapped)}
    summary |= {"review": sum(p.confidence == "review" for p in got.points), "issues": issues}
    print(json.dumps(summary | {"fixture": score, "aiFailed": got.ai_failed}, ensure_ascii=False))
    assert not got.ai_failed
    assert score["pointId"] >= 36  # 읽기 차이까지 포함해 90% 이상
    fixture_regs = {p["source"]["register"] for p in gimac_profile["points"]}
    assert {p.source.register_ for p in mapped} <= fixture_regs  # 고조파 · 디멘드 · MAX는 미분류
    # 초안 규칙 검사 error 0 (읽지 않는 설정 · 정보 칸은 review)
    assert not [k for k in issues if k.endswith(":error")]
