"""실제 Bedrock(읽기 모델)으로 GIMAC1000 표를 읽고 코드 추출과 대조합니다. AWS 자격 증명 필요."""

import collections
import json
import os
from pathlib import Path

import pytest

from autobridge_ai.core.inspect import inspect_document
from autobridge_ai.core.parse_pdf import parse_pdf_manual

GIMAC = os.environ.get("AUTOBRIDGE_GIMAC_PDF", "")
pytestmark = [
    pytest.mark.eval,
    pytest.mark.skipif(not GIMAC or not Path(GIMAC).is_file(), reason="AUTOBRIDGE_GIMAC_PDF 없음"),
]


def test_gimac_ai_read_matches_code():
    groups = inspect_document(GIMAC).page_groups
    got = parse_pdf_manual(GIMAC, groups)
    kinds = collections.Counter(m for r in got.rows for m in r.mismatches)
    summary = got.model_dump(by_alias=True, exclude={"rows"}) | {"byField": kinds}
    print(json.dumps(summary, ensure_ascii=False))  # codeRows · aiRows · mismatched · failedPages …
    assert got.code_rows == 332
    assert got.failed_pages == []
    assert kinds["ai_missing"] + kinds["code_missing"] <= 10  # 줄 재현율 97% 이상
    assert got.mismatched <= 33  # 확인 필요 10% 이하
