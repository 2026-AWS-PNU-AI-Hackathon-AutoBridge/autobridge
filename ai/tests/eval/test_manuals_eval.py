"""실제 제조사 매뉴얼로 읽기 파이프라인을 끝까지 돌려 정답표(tests/eval/gold/<id>.csv)로 채점 — AWS 자격 증명 ·
시험 매뉴얼 목록(AUTOBRIDGE_SAMPLE_MANUALS) 필요. 매뉴얼은 재배포 금지라 레포에 없고, 없으면 건너뜀(CI)."""

import json
import os
from pathlib import Path

import pytest

from autobridge_ai.evaluation.manual_gold import read_manual_gold, score_profile
from autobridge_ai.evaluation.manuals import GOLD_DIR, MeteredClient, run_document

pytestmark = pytest.mark.eval

TUNED = (  # 규칙을 고치며 본 문서 — 정확도 0.9 · 확신 오답 0
    "gavazzi-em24-is-protocol-en",
    "rootech-accura2300-comm-ko",
    "abb-m4m-modbus-map-xlsx",
    "accuenergy-acurev1310-xlsx",
    "accuenergy-acuvim2-v3-xlsx",
    "schneider-pm8000-modbus-xlsx",
    "siemens-pac3200-manual-en",
    "schneider-iem3000-manual-en",
)
NO_TABLE = (  # 레지스터 표가 없는 문서 — 안내로 끝남
    "schneider-iem3000-bacnet-pics",
    "veris-e51h2-bacnet-pics",
    "schneider-pm5300-manual-en",
)


def _manual(doc_id: str) -> Path:
    spec = os.environ.get("AUTOBRIDGE_SAMPLE_MANUALS")
    if not spec or not Path(spec).is_file():
        pytest.skip("시험 매뉴얼 목록(AUTOBRIDGE_SAMPLE_MANUALS)이 없음")
    item = {m["id"]: m for m in json.loads(Path(spec).read_text(encoding="utf-8"))}.get(doc_id)
    if item is None or not Path(item["path"]).is_file():
        pytest.skip(f"매뉴얼 파일이 없음: {doc_id}")
    return Path(item["path"])


@pytest.mark.parametrize("doc_id", TUNED)
def test_tuned_manuals_reach_review_with_gold_accuracy(doc_id):
    got = run_document(_manual(doc_id), client=MeteredClient())
    assert got["status"] == "review", got.get("twin")
    score = score_profile(read_manual_gold(GOLD_DIR / f"{doc_id}.csv"), got["profile"])
    assert score["confidentWrong"] == 0, score["details"]
    assert score["fieldAccuracy"] >= 0.9, score["details"]


@pytest.mark.parametrize("doc_id", NO_TABLE)
def test_documents_without_register_table_end_with_guide(doc_id):
    got = run_document(_manual(doc_id), client=MeteredClient())
    assert got["status"] in ("unsupported", "no_standard_points")
    assert got.get("guide") or got["status"] == "no_standard_points"
