import os
from pathlib import Path

import pytest

from autobridge_ai.core.inspect import inspect_document
from autobridge_ai.core.parse_pdf import FIELDS, parse_pdf_manual


def test_all_match(text_pdf, fake_bedrock):
    # 코드가 버리는 열(R/W · 초기값)을 AI도 옮기지 않으면 불일치 0
    fake = fake_bedrock(lambda kw: fake.rows_from_code(text_pdf, fake.pages(kw)))
    got = parse_pdf_manual(text_pdf, [[1, 2, 3]], client=fake)
    assert (got.code_rows, got.ai_rows, got.mismatched, got.failed_pages) == (4, 4, 0, [])


def test_mismatches_marked_per_cell(text_pdf, fake_bedrock):
    def edit(d):
        if d["register"] == "30005":
            return None  # AI가 놓친 줄
        if d["register"] == "30003":
            d["unit"] = "kA"
        if d["register"] == "30001":
            d["range"] = "0~999.9K"  # 띄어쓰기 · 대소문자만 다름 → 같은 값
        if d["register"] == "1":
            d["note"] = '초기값: "0"'  # 코드가 버리는 초기값 열을 note에 섞음 (실측 26줄)
        return d

    def reply(kw):
        body = fake.rows_from_code(text_pdf, fake.pages(kw), edit)
        body["rows"].append({"page": 1} | dict.fromkeys(FIELDS, "") | {"register": "40001"})
        return body

    fake = fake_bedrock(reply)
    got = parse_pdf_manual(text_pdf, [[1, 2, 3]], client=fake)
    marks = {r.register_: r.mismatches for r in got.rows}
    assert marks == {
        "1": ["note"],
        "30001": [],
        "30003": ["unit"],
        "30005": ["ai_missing"],
        "40001": ["code_missing"],
    }
    assert got.mismatched == 4
    dumped = got.model_dump(by_alias=True, mode="json")
    row = next(r for r in dumped["rows"] if r["register"] == "30003")
    assert row["needsReview"] is True
    assert (row["codeRead"]["unit"], row["aiRead"]["unit"]) == ("A", "kA")


def test_overlap_page_retried_when_first_group_failed(text_pdf, fake_bedrock):
    """앞 묶음에서 실패한 겹친 쪽은 뒤 묶음의 줄을 쓰고, 끝내 못 읽은 쪽 줄은 ai_failed."""
    fake = fake_bedrock(
        lambda kw: (
            "x" if fake.pages(kw) == [1, 3] else fake.rows_from_code(text_pdf, fake.pages(kw))
        )
    )
    got = parse_pdf_manual(text_pdf, [[1, 3], [3]], client=fake)
    assert got.failed_pages == [1]
    assert {r.register_: r.mismatches for r in got.rows if r.mismatches} == {
        "1": ["ai_failed"],
        "30001": ["ai_failed"],
    }


def test_repeated_register_paired_one_to_one(repeated_pdf, fake_bedrock):
    fake = fake_bedrock(lambda kw: fake.rows_from_code(repeated_pdf, fake.pages(kw)))
    got = parse_pdf_manual(repeated_pdf, [[1, 2], [2]], client=fake)  # 2쪽은 두 번 읽힘 → 한 벌
    assert (got.code_rows, got.ai_rows, got.mismatched) == (3, 3, 0)
    assert [(r.page, r.row, r.ai_read.unit, r.ai_read.name) for r in got.rows] == [
        (1, 1, "V", "Avg Voltage"),
        (1, 2, "kV", "Avg Voltage"),
        (2, 1, "V", "Voltage L-N"),
    ]


def test_repeated_register_missing_one_and_blank_register(repeated_pdf, fake_bedrock):
    def reply(kw):
        body = fake.rows_from_code(repeated_pdf, fake.pages(kw))
        body["rows"] = [r for r in body["rows"] if r["unit"] != "kV"]  # 1쪽 두 번째 30001을 놓침
        body["rows"].append({"page": 1} | dict.fromkeys(FIELDS, "") | {"name": "Note row"})
        return body

    fake = fake_bedrock(reply)
    got = parse_pdf_manual(repeated_pdf, [[1, 2]], client=fake)
    marks = [(r.page, r.row, r.register_, r.mismatches) for r in got.rows]
    assert marks == [
        (1, 1, "30001", []),
        (1, 2, "30001", ["ai_missing"]),
        (2, 1, "30001", []),
        (1, None, None, ["code_missing"]),  # 번호가 빈 AI 줄
    ]


GIMAC = os.environ.get("AUTOBRIDGE_GIMAC_PDF", "")


@pytest.mark.skipif(not GIMAC or not Path(GIMAC).is_file(), reason="AUTOBRIDGE_GIMAC_PDF 없음")
def test_gimac_332_rows_with_marked_mismatches(fake_bedrock):
    """가짜 AI가 30001의 FORMAT을 틀리고 30533을 놓침 → 332줄 중 2줄만 확인 필요."""

    def edit(d):
        if d["register"] == "30533":
            return None
        if d["register"] == "30001":
            d["format"] = "F037"
        return d

    fake = fake_bedrock(lambda kw: fake.rows_from_code(GIMAC, fake.pages(kw), edit))
    got = parse_pdf_manual(GIMAC, [[1, 2, 3, 4], [4, 5, 6]], client=fake)
    assert (got.code_rows, got.ai_rows, got.mismatched) == (332, 331, 2)
    assert {r.register_: r.mismatches for r in got.rows if r.mismatches} == {
        "30001": ["format"],
        "30533": ["ai_missing"],
    }


def test_repeated_register_on_wrong_page_paired_after_same_page(repeated_pdf, fake_bedrock):
    """AI가 2쪽 줄을 1쪽으로 적으면: 같은 쪽 짝을 먼저 다 짓고, 남은 줄끼리 page 불일치로 짝지음."""

    def reply(kw):
        body = fake.rows_from_code(repeated_pdf, fake.pages(kw))
        for r in body["rows"]:
            r["page"] = 1
        return body

    fake = fake_bedrock(reply)
    got = parse_pdf_manual(repeated_pdf, [[1, 2]], client=fake)
    assert [(r.page, r.row, r.mismatches) for r in got.rows] == [
        (1, 1, []),
        (1, 2, []),
        (2, 1, ["page"]),
    ]


def test_no_groups_is_error(text_pdf, fake_bedrock):
    with pytest.raises(ValueError, match="쪽 묶음이 없습니다"):
        parse_pdf_manual(text_pdf, [], client=fake_bedrock(lambda kw: {"rows": []}))


def test_overlap_keeps_row_missed_by_first_group(repeated_pdf, fake_bedrock):
    """1쪽을 두 묶음이 읽고 앞 묶음이 첫 30001(V)을 놓침: 뒤 묶음의 그 줄이 제자리에 남고,
    두 묶음이 함께 읽은 30001(kV)은 하나로, 같은 번호의 2쪽 줄도 그대로 남음."""

    def reply(kw):
        body = fake.rows_from_code(repeated_pdf, fake.pages(kw))
        if fake.pages(kw) == [1]:
            body["rows"] = [r for r in body["rows"] if r["unit"] != "V"]
        return body

    fake = fake_bedrock(reply)
    got = parse_pdf_manual(repeated_pdf, [[1], [1, 2]], client=fake)
    assert (got.code_rows, got.ai_rows, got.mismatched) == (3, 3, 0)
    assert [(r.page, r.row, r.ai_read.row, r.ai_read.unit) for r in got.rows] == [
        (1, 1, 1, "V"),
        (1, 2, 2, "kV"),
        (2, 1, 1, "V"),
    ]


def test_overlap_name_only_difference_no_extra_rows(repeated_pdf, fake_bedrock):
    """겹친 쪽 두 읽기가 name만 다르면 줄 수가 늘지 않고(앞 묶음 것), reread:name으로 표시."""

    def reply(kw):
        body = fake.rows_from_code(repeated_pdf, fake.pages(kw))
        if fake.pages(kw) == [1, 2]:
            for r in body["rows"]:
                r["name"] += "V" if r["page"] == 1 else ""  # 뒤 묶음: 1쪽 이름에 단위가 붙음
        return body

    fake = fake_bedrock(reply)
    got = parse_pdf_manual(repeated_pdf, [[1], [1, 2]], client=fake)
    assert (got.ai_rows, got.retried_pages) == (3, [])
    assert [(r.page, r.ai_read.name, r.mismatches) for r in got.rows] == [
        (1, "Avg Voltage", ["reread:name"]),
        (1, "Avg Voltage", ["reread:name"]),
        (2, "Voltage L-N", []),
    ]


@pytest.mark.parametrize(("again_ok", "name"), [(True, "Avg Voltage"), (False, "Avg VoltageV")])
def test_column_error_page_reread_once(text_pdf, fake_bedrock, again_ok, name):
    """한 쪽의 같은 칸이 절반 넘게 코드와 다르면 그 쪽만 1쪽 단독으로 한 번 다시 읽고 덜 다른 쪽을 씀."""

    def reply(kw):
        body = fake.rows_from_code(text_pdf, fake.pages(kw))
        alone = len(fake.pages(kw)) == 1
        for r in body["rows"]:
            if r["page"] == 1 and not (alone and again_ok):
                r["name"] += "V"  # 단위가 이름에 붙음
                r["unit"] = "?" if alone else r["unit"]  # 다시 읽기가 더 틀림
        return body

    fake = fake_bedrock(reply)
    got = parse_pdf_manual(text_pdf, [[1, 2, 3]], client=fake)
    assert [fake.pages(kw) for kw in fake.calls] == [[1, 2, 3], [1]]  # 한 번만
    assert got.retried_pages == [1]
    assert next(r for r in got.rows if r.register_ == "30001").ai_read.name == name
    assert got.mismatched == (0 if again_ok else 2)


def test_mixed_format_ai_only_rows_code_missing(mixed_pdf, fake_bedrock):
    """혼합 양식: 두 쪽 모두 코드가 읽어 대조되고, AI만 찾은 줄은 code_missing."""

    def reply(kw):
        body = fake.rows_from_code(mixed_pdf, fake.pages(kw))
        body["rows"].append({"page": 2} | dict.fromkeys(FIELDS, "") | {"register": "3004", "name": "Current C"})  # fmt: skip
        return body

    fake = fake_bedrock(reply)
    groups = inspect_document(mixed_pdf).page_groups
    got = parse_pdf_manual(mixed_pdf, groups, client=fake)
    assert (groups, got.retried_pages, len(fake.calls)) == ([[1, 2]], [], 1)
    assert [(r.page, r.register_, r.mismatches) for r in got.rows] == [
        (1, "30001", []),
        (1, "30003", []),
        (2, "3000", []),
        (2, "3002", []),
        (2, "3004", ["code_missing"]),
    ]
