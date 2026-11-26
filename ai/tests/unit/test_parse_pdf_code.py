import os
from pathlib import Path

import boto3
import pytest
from moto import mock_aws

from autobridge_ai.core.parse_pdf import _header_map, extract_code_rows, page_assets, page_count
from autobridge_ai.store.s3 import page_key, put_pages


def test_code_rows_keep_cells_and_continue_header(text_pdf):
    rows = extract_code_rows(text_pdf)
    assert [(r.page, r.row, r.register_) for r in rows] == [
        (1, 1, "1"),
        (1, 2, "30001"),
        (3, 1, "30003"),
        (3, 2, "30005"),
    ]
    volt = rows[1]
    assert (volt.address, volt.byte, volt.name) == ("0", "4", "Avg Voltage")
    assert (volt.range, volt.unit, volt.format, volt.swap) == ("0 ~ 999.9k", "V", "F004", "O")
    assert volt.access == "R"  # 'R/W' 머리글 = 속성 열


def test_header_map_drops_initial_value_column():
    """GIMAC 6쪽 머리글: 초기값 열은 칸이 없어 버리고, 비고는 note."""
    head: list[str | None] = [
        "주소",
        "ADDRESS",
        "BYTE",
        "이름",
        "RANGE",
        "UNIT",
        "FORMAT",
        "속성",
        "초기값",
        "비고",
    ]
    found = _header_map(head)
    assert found is not None and 8 not in found
    assert (found[0], found[9]) == ("register", "note")


def test_page_assets_png_and_text(text_pdf):
    assets = list(page_assets(text_pdf))
    assert page_count(text_pdf) == 3
    assert [n for n, _, _ in assets] == [1, 2, 3]
    assert all(png.startswith(b"\x89PNG") for _, png, _ in assets)
    assert "IEEE754" in assets[1][2]


def test_page_key_rejects_path_escape():
    assert page_key("doc_01", 3, "png") == "pages/doc_01/p3.png"
    with pytest.raises(ValueError):
        page_key("../uploads", 1, "png")


@mock_aws
def test_put_pages_to_s3(text_pdf, clean_env):
    clean_env.setenv("AWS_DEFAULT_REGION", "ap-northeast-2")
    s3 = boto3.client("s3", region_name="ap-northeast-2")
    s3.create_bucket(
        Bucket="autobridge-test", CreateBucketConfiguration={"LocationConstraint": "ap-northeast-2"}
    )
    keys = put_pages("doc_01", page_assets(text_pdf), client=s3, bucket="autobridge-test")
    assert keys[:2] == ["pages/doc_01/p1.png", "pages/doc_01/p1.txt"]
    assert len(keys) == 6
    txt = s3.get_object(Bucket="autobridge-test", Key="pages/doc_01/p2.txt")
    assert txt["ContentType"].startswith("text/plain")
    assert "IEEE754" in txt["Body"].read().decode()


GIMAC = os.environ.get("AUTOBRIDGE_GIMAC_PDF", "")


@pytest.mark.skipif(not GIMAC or not Path(GIMAC).is_file(), reason="AUTOBRIDGE_GIMAC_PDF 없음")
def test_gimac_332_rows():
    """실제 GIMAC1000 Modbus Map V4.4 (21쪽): 표 332줄, 표가 있는 쪽 1~6."""
    rows = extract_code_rows(GIMAC)
    assert len(rows) == 332
    assert sorted({r.page for r in rows}) == [1, 2, 3, 4, 5, 6]
    first = rows[0]
    assert (first.register_, first.name, first.access) == ("1", "Wh RESET", "W")
    volt = next(r for r in rows if r.register_ == "30001")
    assert (volt.address, volt.format, volt.unit, volt.swap) == ("0", "F004", "V", "O")
    giga = next(r for r in rows if r.register_ == "30033")
    assert "30531" in (giga.note or "")
    assert sum("EX Model" in (r.note or "") for r in rows) == 243
