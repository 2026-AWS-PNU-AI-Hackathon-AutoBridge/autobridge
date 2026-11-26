"""표 칸 정리(core/table_cells) — 머리글 의미 · 가로 · 세로 병합 칸 · Excel 병합 칸 · 주소 체계 다수결."""

from dataclasses import dataclass

import pytest
from tests.support import resolved

from autobridge_ai.core.addressing import plan_addresses
from autobridge_ai.core.numbering import Numbering, document_numbering
from autobridge_ai.core.parse_excel import fill_merged
from autobridge_ai.core.parse_pdf import TableRow
from autobridge_ai.core.table_cells import FILL, fill_down, header_field, header_map, logical_rows


@pytest.mark.parametrize(
    ("text", "want"),
    [
        ("REGISTER", "register"),
        ("Modicom\naddress", "register"),
        ("Offset", "register"),
        ("주소", "register"),
        ("Length\n(words)", "words"),
        ("Nr of registers", "words"),
        ("BYTE", "byte"),
        ("REGISTER NAME", "name"),
        ("Parameter", "name"),
        ("VARIABLE\nENG. UNIT", "name_unit"),
        ("Units", "unit"),
        ("Data\nFormat", "format"),
        ("Data Type", "format"),
        ("속성", "access"),
        ("R/W", "access"),
        ("Permissions", "access"),
        ("Resolution", "scale"),
        ("Notes", "note"),
        ("비고", "note"),
        ("초기값", None),
        ("32", None),
        ("This register holds the long explanation of the device", None),
    ],
)
def test_header_field(text, want):
    assert header_field(text) == want


def test_header_map_two_address_columns_and_description_only():
    em24 = ["Modicom\naddress", "Physical\naddress", "Length\n(words)", "VARIABLE\nENG. UNIT", "Data\nFormat", "Notes"]  # fmt: skip
    assert header_map(em24) == {0: "register", 1: "address", 2: "words", 3: "name_unit", 4: "format", 5: "note"}  # fmt: skip
    assert header_map(["Item", "Value", "Note"]) is None  # 번호 · 주소 열 없음
    assert header_map(["300001", "0000h", "2", "V L1-N"]) is None  # 자료 줄


@dataclass
class _Row:
    cells: tuple


@dataclass
class _Table:
    """pdfplumber Table 흉내 — 줄마다 칸 상자(x0, top, x1, bottom) 또는 None(병합으로 덮임)."""

    rows: list
    text: list

    def extract(self):
        return self.text


def _box(x0, x1):
    return (x0, 0, x1, 10)


def test_logical_rows_collapse_horizontal_spans():
    """Rootech: 머리글은 칸이 잘게(15열), 자료 줄은 3열씩 병합 — 논리 열 5개로 접고 머리글 글자를 모음."""
    head = [_box(10 * j, 10 * j + 10) for j in range(6)]
    data = [_box(0, 30), None, None, _box(30, 60), None, None]
    table = _Table(
        rows=[_Row(tuple(head)), _Row(tuple(data)), _Row(tuple(data))],
        text=[
            ["", "Register", "", "", "Name", ""],
            ["11101", None, None, "Van", None, None],
            ["11103", None, None, "Vbn", None, None],
        ],
    )
    assert logical_rows(table) == [["Register", "Name"], ["11101", "Van"], ["11103", "Vbn"]]


def test_vertical_merge_fills_down():
    """EM24: 'Value weight: Volt*10'이 세 줄에 걸친 병합 칸 → 덮인 줄도 같은 값, 빈 칸('')은 빈 칸."""
    full = tuple(_box(10 * j, 10 * j + 10) for j in range(3))
    merged = (full[0], full[1], None)
    table = _Table(
        rows=[_Row(full), _Row(merged), _Row(merged), _Row(full)],
        text=[
            ["300001", "V L1-N", "Volt*10"],
            ["300003", "V L2-N", None],
            ["300005", "V L3-N", None],
            ["300013", "A L1", ""],
        ],
    )
    grid = logical_rows(table)
    assert grid[1][2] is FILL and grid[3][2] == ""
    assert [r[2] for r in fill_down(grid)] == ["Volt*10", "Volt*10", "Volt*10", ""]
    assert fill_down([[FILL, "x"]], above=["prev", "y"]) == [["prev", "x"]]  # 앞 쪽에서 이어짐


def test_excel_fill_merged():
    rows = [["Block (0x03 Read)", "2000H"], [None, "2002H"], [None, "2004H"]]
    fill_merged(rows, [(1, 1, 1, 3)])
    assert [r[0] for r in rows] == ["Block (0x03 Read)"] * 3


def _rows(pairs, page=1):
    return [TableRow(page=page, row=i, register=a, address=b) for i, (a, b) in enumerate(pairs)]


def test_address_plan_modicon_and_hex():
    plan = plan_addresses(_rows([("300001", "0000h"), ("300013", "000Ch")]), None)
    got = resolved(plan, _rows([("300013", "000Ch")])[0])
    assert plan.relation == "modicon" and (got.register, got.address, got.fcs, got.inferred) == (300013, 12, {4}, False)  # fmt: skip


def test_address_plan_same_address_in_two_radixes():
    """ABB: Hex 열 일부가 숫자(5000)로 저장 — 같은 열의 '500C' 때문에 16진 열로 보고 Dec 열과 같은 주소로 확인."""
    rows = _rows([("5000", "20480"), ("500C", "20492"), ("5004", "20484")])
    plan = plan_addresses(rows, Numbering(3, False, 0, "", assumed=True))
    got = resolved(plan, rows[0])
    assert plan.relation == "same" and (got.register, got.address, got.fcs) == (420481, 20480, {3, 6, 16})  # fmt: skip
    assert got.inferred  # 읽기 명령이 문서에 없어 가정
    told = resolved(plan_addresses(rows, Numbering(3, False, 4, "(0x03 Read)")), rows[1])
    assert (told.address, told.inferred) == (20492, False)
    assert isinstance(plan_addresses(rows, None).resolve(rows[0]), str)  # fc 규칙이 없으면 못 정함


def test_address_plan_plus_one_beats_coil_range():
    """1부터 센 번호(3028) + 0부터 센 16진 주소(0BD3): 접두 없는 번호는 Modicon 코일로 보지 않음."""
    rows = _rows([("3028", "0BD3"), ("3030", "0BD5")])
    plan = plan_addresses(rows, Numbering(3, False, 1, "Read Holding Registers"))
    got = resolved(plan, rows[0])
    assert plan.relation == "plus_one" and (got.address, got.fcs) == (3027, {3, 6, 16})


def test_address_plan_single_column_offset_base():
    """Rootech: 번호 한 열(1부터) + Offset 표(기준 번호 11201 + Offset) → 문서 규칙, 확인 필요."""
    rule = Numbering(3, True, 190, "register에서 1을 빼서")
    rows = [TableRow(page=1, register="11101"), TableRow(page=2, register="6", base=11201)]
    plan = plan_addresses(rows, rule)
    a, b = (resolved(plan, r) for r in rows)
    assert plan.relation is None and (a.address, b.address, a.inferred) == (11100, 11206, True)


def test_single_column_header_meaning():
    """번호 · 주소 열이 하나뿐인 표: Address · Offset은 0부터 센 주소, Register · 주소(GIMAC)는 매뉴얼 번호."""
    assert header_map(["Offset", "Name", "Format", "Access"])[0] == "address"
    assert header_map(["Modbus Register", "Name", "Units", "Format"])[0] == "register"
    assert header_map(["주소", "이름", "FORMAT", "속성"])[0] == "register"
    two = header_map(["Register", "Address", "Name", "Format"])
    assert two == {0: "register", 1: "address", 2: "name", 3: "format"}


def test_register_only_column_assumes_one_based_by_convention():
    """1부터 센다는 문장이 없어도 번호 열은 Modbus 관례(번호 = 주소 + 1)로 가정 — 확인 필요 · 현장 확인 문구."""
    rule = document_numbering({1: "Function 03 Read Holding Registers"})
    row = TableRow(page=1, register="3000")
    got = resolved(plan_addresses([row], rule), row)
    assert (got.address, got.fcs, got.inferred) == (2999, {3, 6, 16}, True)
    assert "관례" in rule.site_check()
