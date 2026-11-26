import os
from pathlib import Path

import openpyxl
import pytest
from tests.unit.conftest import _esc, _table_stream, make_pdf

from autobridge_ai.core.inspect import inspect_document, page_groups, unreadable_reason

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"


@pytest.mark.parametrize(
    ("pages", "groups"),
    [
        ([], []),
        ([3], [[3]]),
        ([1, 10], [[1, 10]]),  # 표 없는 2~9쪽은 넣지 않음
        ([1, 2, 3, 4], [[1, 2, 3, 4]]),
        ([1, 2, 3, 4, 5, 6], [[1, 2, 3, 4], [4, 5, 6]]),
        ([1, 3, 5, 7, 9, 11, 13], [[1, 3, 5, 7], [7, 9, 11, 13]]),
        ([1, 2, 3, 4, 5, 6, 7, 8], [[1, 2, 3, 4], [4, 5, 6, 7], [7, 8]]),
    ],
)
def test_page_groups_overlap_last_page(pages, groups):
    assert page_groups(pages) == groups


def test_text_pdf_finds_table_pages_and_rows(text_pdf):
    got = inspect_document(text_pdf)
    assert got.doc_type == "text_pdf"
    assert got.pages == 3
    assert got.table_pages == [1, 3]
    assert got.page_groups == [[1, 3]]  # 표 없는 2쪽은 빠짐
    assert got.table_rows == 4
    assert any("번호 줄 4개" in r for r in got.reasons)
    assert got.model_dump(by_alias=True)["docType"] == "text_pdf"


def test_scanned_pdf_has_almost_no_chars(scanned_pdf):
    got = inspect_document(scanned_pdf)
    assert (got.doc_type, got.pages, got.table_rows) == ("scanned_pdf", 2, None)
    assert any("쪽당 0" in r for r in got.reasons)


def _xlsx(path: Path, rows: list[list]) -> Path:
    wb = openpyxl.Workbook()
    for r in rows:
        wb.active.append(r)
    wb.save(path)
    return path


def test_excel_and_bacnet_by_content_not_extension(tmp_path):
    excel = _xlsx(tmp_path / "map.bin", [["Register", "Name", "Units"], [3000, "Current A", "A"]])
    got = inspect_document(excel)
    assert got.doc_type == "excel"
    assert "시트 1개" in got.reasons

    bacnet = _xlsx(tmp_path / "obj.xlsx", [["Object Type", "Object Instance", "Object Name"]])
    assert inspect_document(bacnet).doc_type == "bacnet_list"


def test_bacnet_header_on_later_sheet(tmp_path):
    """첫 시트가 20줄을 넘어도 둘째 시트의 BACnet 머리글을 따로 봅니다."""
    wb = openpyxl.Workbook()
    for i in range(30):
        wb.active.append(["Cover", f"line {i}", "-"])
    wb.create_sheet("Objects").append(["Object Name", "Object Type", "Object Instance"])
    wb.save(path := tmp_path / "multi.xlsx")
    got = inspect_document(path)
    assert got.doc_type == "bacnet_list"
    assert "시트 2개" in got.reasons


def test_unknown_header_pdf_goes_to_ai(vendor_pdf, text_only_pdf, other_table_pdf):
    """다른 제조사 머리글(Register Address · Description · Data Type · Units)도 낱말 규칙으로 읽고, 표 후보가
    없으면 글 줄에 레지스터 줄(번호 · 자료형)이 보이는 쪽만 AI 읽기 대상으로, 그것도 없으면 레지스터 표 없음."""
    got = inspect_document(vendor_pdf)
    assert (got.doc_type, got.table_pages, got.page_groups, got.table_rows) == (
        "text_pdf",
        [2],
        [[2]],
        2,
    )

    got = inspect_document(other_table_pdf)  # 번호 열 · 레지스터 줄이 없는 표 → AI로 읽지 않음
    assert (got.doc_type, got.table_pages, got.table_rows) == ("unknown", [], None)
    assert "레지스터 표가 없는 문서" in unreadable_reason(got)

    got = inspect_document(text_only_pdf)  # 표 선 없이 글로 적은 레지스터 줄
    assert (got.table_pages, got.page_groups, got.table_rows) == ([1, 2], [[1, 2]], None)
    assert any("레지스터 줄 글이 보이는 쪽" in r for r in got.reasons)


def test_bacnet_object_table_pdf(tmp_path):
    """Modbus 레지스터 표 없이 BACnet 객체 표만 있는 PDF → bacnet_list, AI로 읽지 않고 안내."""
    rows = [["Object ID", "Object name", "Units"], ["3000", "Current-PhA", "A"], ["3002", "Current-PhB", "A"]]  # fmt: skip
    got = inspect_document(make_pdf(tmp_path / "bacnet.pdf", [_table_stream(rows)]))
    assert (got.doc_type, got.page_groups) == ("bacnet_list", [])
    assert "BACnet 객체 목록만" in unreadable_reason(got)


def test_pics_pdf(tmp_path):
    prose = "BT /F1 10 Tf 30 700 Td (" + _esc("BACnet Protocol Implementation Conformance Statement") + ") Tj ET"  # fmt: skip
    got = inspect_document(make_pdf(tmp_path / "pics.pdf", [prose]))
    assert got.doc_type == "unknown" and "PICS" in unreadable_reason(got)


def test_continued_pages_without_header(continued_vendor_pdf, mixed_pdf):
    """머리글이 1쪽에만 있는 모르는 양식 표: 열 수 · 번호 열이 같은 2 · 3쪽을 잇고, 열 수가 달라도 앞 열이
    번호로 시작하는 줄이 2개 이상인 4쪽도 이음(쪽마다 병합 칸이 달리 잘리는 표 — Rootech Accura 2300)."""
    got = inspect_document(continued_vendor_pdf)
    assert (got.table_pages, got.page_groups, got.table_rows) == (
        [1, 2, 3, 4],
        [[1, 2, 3, 4]],
        6,  # 1~3쪽은 코드가 머리글을 이어 읽음
    )
    assert any("머리글 없이 이어지는 쪽 [4]" in r for r in got.reasons)
    assert not any("이어지는 쪽" in r for r in inspect_document(mixed_pdf).reasons)


def test_mixed_pdf_adds_candidate_pages(mixed_pdf):
    """쪽마다 다른 양식의 표(GIMAC 꼴 · 다른 제조사 꼴)를 모두 코드가 읽어 묶음에 넣음. 줄 수는 코드가 센 것."""
    got = inspect_document(mixed_pdf)
    assert (got.table_pages, got.page_groups, got.table_rows) == ([1, 2], [[1, 2]], 4)


def test_bacnet_csv(tmp_path):
    got = inspect_document(FIXTURES / "bacnet_objects.csv")
    assert got.doc_type == "bacnet_list"
    assert "BACnet 객체 머리글 있음" in got.reasons


def test_unknown(tmp_path):
    plain = tmp_path / "note.csv"
    plain.write_text("hello,world\n", encoding="utf-8")
    assert inspect_document(plain).doc_type == "unknown"
    binary = tmp_path / "x.bin"
    binary.write_bytes(b"\x00\xff\xfe\x00junk")
    assert inspect_document(binary).doc_type == "unknown"
    broken_zip = tmp_path / "x.xlsx"
    broken_zip.write_bytes(b"PK\x03\x04not a zip")
    assert inspect_document(broken_zip).doc_type == "unknown"


GIMAC = os.environ.get("AUTOBRIDGE_GIMAC_PDF", "")


@pytest.mark.skipif(not GIMAC or not Path(GIMAC).is_file(), reason="AUTOBRIDGE_GIMAC_PDF 없음")
def test_gimac_inspection():
    got = inspect_document(GIMAC)
    assert (got.doc_type, got.pages, got.table_rows) == ("text_pdf", 21, 332)
    assert got.table_pages == [1, 2, 3, 4, 5, 6]
    assert got.page_groups == [[1, 2, 3, 4], [4, 5, 6]]
