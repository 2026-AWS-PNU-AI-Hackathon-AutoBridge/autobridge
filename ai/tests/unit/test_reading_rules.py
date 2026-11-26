"""읽기 일반 규칙 — 매뉴얼 없이 합성 표 · 글로 (공백 사라진 글 · 여러 줄 머리글 · 좌우 표 · 상 · 방향 · 파생 값 ·
번호 체계 단서 · 같은 이름을 고른 여러 줄 · 칸 차지 순서 · 두 읽기 칸 배치 맞춤)."""

import json

import pytest
from tests.support import resolved

from autobridge_ai.core.addressing import plan_addresses
from autobridge_ai.core.dictionary import get_dictionary
from autobridge_ai.core.generate import MODEL_CHECK, generate_profile
from autobridge_ai.core.notation import parse_scale
from autobridge_ai.core.numbering import Numbering, document_numbering
from autobridge_ai.core.parse_pdf import TableRow, _as_name, _described, crossed
from autobridge_ai.core.pdf_text import glued, mean_word_length, table_settings
from autobridge_ai.core.sheet_tables import find_tables, is_number, row_label
from autobridge_ai.core.standardize import (
    UNMAPPED,
    candidates,
    direction,
    phase,
    standardize,
)
from autobridge_ai.core.table_cells import header_map

D = get_dictionary()


# ── PDF 글자: 낱말 사이 공백이 사라진 문서 ─────────────────────────────────────────
def test_glued_text_is_detected_by_word_length():
    normal = "The address is the data used in the Modbus frame for each register " * 3
    squashed = " ".join(["TheaddressisthedatausedintheModbusframe", "VoltageL1-N"] * 15)
    words = mean_word_length(normal)
    assert words is not None and 4 < words < 6
    assert not glued([normal, normal]) and glued([squashed, squashed, normal])
    assert mean_word_length("3000 3002") is None  # 영문 낱말이 적은 쪽(표만)은 판정에 쓰지 않음
    assert table_settings({"x_tolerance_ratio": 0.15}) == {"text_x_tolerance_ratio": 0.15}


# ── Excel 시트 표: 여러 줄 머리글 · 좌우 표 · 소제목 줄 ──────────────────────────────
def _grid(rows: list[list]) -> list[list[str | None]]:
    return [[None if v is None else str(v) for v in r] for r in rows]


def test_two_line_header_with_merged_cells_and_range_addresses():
    """머리글 2줄(병합 'Parameter Mode' 아래 Primary · Secondary), 주소가 범위 글자('4000H-4001H')."""
    raw = _grid([
        ["Basic Measurements: 03H Read", None, None, None, None, None],
        ["Address (Hex)", "Address (Dec)", "Parameter", "Parameter Mode", None, "Data Type"],
        [None, None, None, "Primary Mode", "Secondary Mode", None],
        ["4000H-4001H", "16384-16385", "Frequency", "F=Rx", "F=Rx", "Float"],
        ["4002H-4003H", "16386-16387", "Phase A voltage", "U=Rx", "U=Rx*(PT1/PT2)", "Float"],
    ])  # fmt: skip
    filled = [list(r) for r in raw]
    for c in range(6):  # 병합을 푼 값: 제목은 가로, 머리글은 세로(A2:A3 …) · 가로(D2:E2)
        filled[0][c] = raw[0][0]
    for c in (0, 1, 2, 5):
        filled[2][c] = raw[1][c]
    filled[1][4] = "Parameter Mode"
    (t,) = find_tables(filled, raw, scan_rows=20)
    assert (t.header_row, t.data_start, t.data_rows) == (1, 3, 2)
    assert t.headers[3:5] == ["Parameter Mode / Primary Mode", "Parameter Mode / Secondary Mode"]
    assert is_number("4000H-4001H") and is_number("16384-16385") and not is_number("Add")


def test_side_by_side_tables_are_split_and_labels_kept():
    head = ["Address (Hex)", "Address (Dec)", "Parameter", "Data Type"]
    raw = _grid([
        [*head, None, *head],
        ["Va Harmonic Amplitude", None, None, None, None, "Va Harmonic Phase", None, None, None],
        ["6E00H", 28160, "V1 2nd Harmonic", "Word", None, "6F74H", 28532, "V1 2nd Angle", "Word"],
        ["6E01H", 28161, "V1 3rd Harmonic", "Word", None, "6F75H", 28533, "V1 3rd Angle", "Word"],
    ])  # fmt: skip
    filled = [list(r) for r in raw]
    filled[1][1:4] = [raw[1][0]] * 3
    filled[1][6:9] = [raw[1][5]] * 3
    left, right = find_tables(filled, raw, scan_rows=20)
    assert (left.columns, right.columns) == ((0, 4), (5, 9))
    assert left.headers == head and right.headers == head  # 병합 제목 줄은 머리글에 넣지 않음
    assert row_label(filled[1][5:9], range(4)) == "Va Harmonic Phase"


def test_title_and_document_info_rows_are_not_headers():
    """세 칸짜리 문서 정보 줄 다음 줄이 칸이 더 많은 머리글이면, 정보 줄은 하위 머리글이 아니라 제목."""
    raw = _grid([
        ["Product: PM", "Document: Map", "Revision: B"],
        ["Register", "Name", "Units", "Type"],
        [3000, "Current A", "A", "FLOAT32"],
    ])  # fmt: skip
    (t,) = find_tables(raw, raw, scan_rows=20)
    assert (t.header_row, t.headers) == (1, ["Register", "Name", "Units", "Type"])


# ── PDF 머리글: 번호 · 주소 열 이름 · 속성 · 크기 ───────────────────────────────────
def test_header_columns_follow_their_names():
    """'Address | Register' 순서면 이름대로 (AI 읽기도 이름대로 적음). '(R/W/WC)'는 속성, Size는 워드 수."""
    got = header_map(["Address", "Register", "Action (R/W/WC)", "Size", "Type", "Units", "Description"])  # fmt: skip
    assert got == {0: "address", 1: "register", 2: "access", 3: "words", 4: "format", 5: "unit", 6: "note"}  # fmt: skip
    same = header_map(["Address (Hex)", "Address (Dec)", "Parameter", "Data Type"])
    assert (same[0], same[1]) == ("register", "address")  # 둘 다 주소 이름이면 차례대로


def test_ai_columns_aligned_to_code_layout():
    code = [TableRow(page=1, register="3000", address="0x0BB7", name="Current"), TableRow(page=1, register="3002", address="0x0BB9", name="I2")]  # fmt: skip
    flipped = [TableRow(page=1, register="0x0BB7", address="3000"), TableRow(page=1, register="0x0BB9", address="3002")]  # fmt: skip
    assert crossed(code, flipped) and not crossed(code, code)
    assert _described(code, 1) and not _described(code, 2)
    ai = TableRow(page=1, register="3000", note="I1: phase 1 current")
    assert (_as_name(ai).name, _as_name(ai).note) == ("I1: phase 1 current", None)


# ── 상 · 방향 · 파생 값 · 단위 없는 줄 ──────────────────────────────────────────────
@pytest.mark.parametrize(
    ("text", "want"),
    [
        ("Voltage Va-n", "A"),
        ("Voltage Va-b", "AB"),  # 'Va'만 보고 A로 읽지 않음
        ("Voltage A-B", "AB"),
        ("Voltage C-N", "C"),
        ("Current a", "A"),
        ("Active Power B", "B"),
        ("Power Factor A Lagging", "A"),
        ("Phase 2 voltage", "B"),
        ("Line voltage 3-1", "CA"),
        ("Line Voltage AB", "AB"),
        ("U12", "AB"),
        ("IL3", "C"),
        ("Active Power Phase 1", "A"),
        ("In: Neutral current", "N"),  # 중성선 · 접지 전류는 상 전류도 평균 전류도 아님
        ("Current N", "N"),
        ("Average Line-Neutral Voltage", None),
        ("Voltage L-N Avg", None),
        ("Current (A)", None),  # 괄호 안 단위
    ],
)
def test_more_phase_spellings(text, want):
    assert phase(text) == want


def row(name: str, unit: str | None, **kw) -> TableRow:
    return TableRow(page=1, register=kw.pop("register", "30001"), address=kw.pop("address", "0"), name=name, unit=unit, format=kw.pop("format", "Float32"), access=kw.pop("access", "R"), **kw)  # fmt: skip


def test_energy_direction_words():
    """delivered · received는 문서마다 뜻이 반대 — 그 말뿐이면 두 방향 다 후보(확인 필요)."""
    assert direction(row("Active Energy Delivered (Into Load)", "kWh")) == {"import"}
    assert direction(row("Active Energy Received (Out of Load)", "kWh")) == {"export"}
    assert direction(row("Received kWh", "kWh", note="수전 유효전력량")) == {"import"}
    assert direction(row("Reactive Energy Received", "kVARh")) == {"import", "export"}
    assert direction(row("Total Energy", "kWh")) == {"import"}
    assert candidates(row("Active Energy Received", "kWh"), D) == ["energy_active_import", "energy_active_export"]  # fmt: skip
    assert candidates(row("Import Energy", "kWh"), D) == ["energy_active_import"]


@pytest.mark.parametrize(
    "name",
    [
        "Active Energy Import Tariff 1",  # 요금제별 값
        "Active Energy Delivered Interval",
        "Active Energy in Quadrant I",
        "Displacement Power Factor Total",
        "Total Fundamental Active Power",
        "Current Unbalance",
    ],
)
def test_partial_and_derived_values_have_no_plain_candidates(name):
    unit = "kWh" if "Energy" in name else "kW" if "Power" in name and "Factor" not in name else "A"
    assert candidates(row(name, None if "Factor" in name else unit), D) == []


def test_partial_words_look_at_row_name_not_table_title():
    """표 위 설명 문장('선택한 aggregation 구간에 대한 …')의 말로 표 전체를 파생 값으로 보지 않음."""
    title = "이 map은 선택한 aggregation 구간에 대한 전압 계측 데이터를 제공한다"
    assert candidates(row("Voltage Van", "V", section=title), D) == ["volt_a"]
    assert (
        candidates(row("Voltage Van", "V", section="Voltage Max/Min"), D) == []
    )  # 파생 값 말은 제목도 봄


def test_blank_unit_rows_narrowed_by_quantity_words():
    assert candidates(row("Power Factor Total", "---"), D) == ["pf_total"]  # '---'는 단위 없음
    assert candidates(row("Frequency", None), D) == ["freq"]
    assert len(candidates(row("Something", ""), D)) > 1  # 양 낱말이 없으면 그대로 넓게


# ── 배율 식 ─────────────────────────────────────────────────────────────────────
@pytest.mark.parametrize(
    ("text", "factor", "assumed"),
    [
        ("P=[Rx*(PT1/PT2)*(CT1/CT2)]/1000", 0.001, True),  # 대괄호
        ("Rx/10", 0.1, False),  # '=' 없이 값 기호부터
        # 비고에 붙은 다른 칸 글
        ("P=[Rx*(PT1/PT2)]/1000 / 형식 원문: Float / Symbol: Psum", 0.001, True),
        ("F=Rx", 1.0, False),
        ("U=Rx*100%/10", 10.0, False),
        ("Ep_Imp=Rx/10", 0.1, False),
    ],
)
def test_formula_scales(text, factor, assumed):
    got = parse_scale(text)
    assert got is not None and got.factor == pytest.approx(factor) and got.assumed is assumed


def test_non_formula_text_is_not_a_scale():
    assert parse_scale("R/W") is None and parse_scale("Range: 0~100") is None


# ── 번호 체계: 문장 · 0번 단서 ──────────────────────────────────────────────────────
def test_numbering_sentences():
    iem = document_numbering({56: "use function 3 (Read Holding Registers).\n"
                              "Register: register number in decimal (register = address + 1).\n"
                              "Address: The address is the data used in the Modbus frame.",
                              65: "Addition to PF Registers: Values ranging from +1 to -1"})  # fmt: skip
    assert (iem.fc, iem.one_based, iem.page, iem.zero_based, iem.assumed) == (
        3,
        True,
        56,
        True,
        False,
    )
    loose = document_numbering(
        {1: "PF Registers: Values ranging from +1 to -1. Read Holding Registers"}
    )
    assert not loose.one_based  # '-1'만으로는 1부터 센다는 문장이 아님
    assert document_numbering({1: "Block ranges are inclusive, 0-based addresses"}).zero_based
    both = document_numbering({1: "register에서 1을 빼서", 2: "FC 3 holding", 3: "FC 4 input"})
    assert both.assumed and not both.documents(register_only=True)  # 읽기 명령이 갈리면 가정


def test_zero_in_register_column_means_zero_based():
    rule = Numbering(3, False, 0, "", assumed=True, one_based_assumed=True)
    rows = [TableRow(page=1, register=str(n), name="x", format="Float32") for n in (0, 2, 4)]
    plan = plan_addresses(rows, rule)
    got = resolved(plan, rows[1])
    assert plan.zero_pages == {1} and (got.address, got.unsure) == (2, True)
    other = TableRow(
        page=2, register="3000", name="x", format="Float32"
    )  # 0번이 없는 다른 시트는 관례대로
    assert resolved(plan_addresses([*rows, other], rule), other).address == 2999
    ones = [TableRow(page=1, register=str(n), name="x", format="Float32") for n in (1, 3)]
    assert resolved(plan_addresses(ones, rule), ones[0]).address == 0  # 관례(1부터)로 가정


# ── 같은 이름을 고른 여러 줄 · 칸 차지 ──────────────────────────────────────────────
def _choose(answer: dict[str, str]):
    def reply(kw):
        text = kw["messages"][0]["content"][0]["text"]
        sent = json.loads(text.split("<document>\n", 1)[1].split("\n</document>", 1)[0])
        return {"choices": [{"row": r["row"], "pointId": answer.get(r["name"], UNMAPPED)} for r in sent]}  # fmt: skip

    return reply


def test_same_name_in_several_rows_keeps_best_and_marks_review(fake_bedrock):
    """평균 전압을 선간 평균 · 상전압 평균 둘 다 고르면 상전압 평균이, 설정값(R/W) 주파수보다 읽기 전용이 이름을 갖고,
    둘 이상이 고른 이름은 표만으로 정할 수 없어 확인 필요."""
    rows = [
        row("Frequency", None, register="44094", address="4093", access="R/W"),
        row("Voltage L-L Avg", "V", register="43027", address="3026"),
        row("Voltage L-N Avg", "V", register="43037", address="3036"),
        row("Frequency", "Hz", register="43111", address="3110"),
        row("Current Avg", "A", register="43011", address="3010"),
    ]
    answer = {"Voltage L-L Avg": "volt_avg", "Voltage L-N Avg": "volt_avg", "Frequency": "freq", "Current Avg": "curr_avg"}  # fmt: skip
    got = standardize(rows, client=fake_bedrock(_choose(answer)))
    by = {p.point_id: p for p in got.points}
    assert by["volt_avg"].source.address == 3036 and by["freq"].source.address == 3110
    assert by["volt_avg"].confidence == by["freq"].confidence == "review"
    assert by["curr_avg"].confidence == "high"  # 한 줄만 고른 이름
    assert {p.point_id for p in got.points if p.kind == "unclassified"} == {"unclassified_44094", "unclassified_43027"}  # fmt: skip


def test_typed_rows_claim_cells_before_untyped_summary_rows(fake_bedrock):
    """앞 시트의 개요 줄(자료형 없음)이 실제 값 줄의 칸을 먼저 차지하지 않음."""
    summary = TableRow(page=1, row=1, register="2000H", address="8192", name="Real-time block")
    value = TableRow(page=2, row=1, register="2000H", address="8192", name="Total Current", unit="A", format="Float32", access="R")  # fmt: skip
    got = standardize([summary, value], client=fake_bedrock(_choose({})), numbering=Numbering(3, False, 1, "0x03 Read"))  # fmt: skip
    assert [p.evidence.page for p in got.points] == [2] and got.skipped == [summary]


def test_model_only_points_become_one_site_check(gimac_profile):
    """모델 전용 칸(requires.model)은 포인트마다 확인 필요가 아니라 프로파일 현장 확인 항목 한 줄."""
    from autobridge_ai.contracts.message_models import ProfileDoc

    doc = ProfileDoc.model_validate(gimac_profile)
    args = {k: getattr(doc, k) for k in ("profile_id", "source_doc_hash", "device", "connection")}
    draft = generate_profile(doc.points, pages=None, **args)
    checks = [c for c in draft.profile.site_checks if c.startswith(MODEL_CHECK.format(model="EX"))]
    assert len(checks) == 1 and "12개 포인트" in checks[0]


def test_ai_moving_text_to_another_column_is_the_same_read():
    """단위 · 배율 · 속성 열이 없는 표에서 AI가 이름 · 비고의 글을 다른 칸에 옮겨도 같은 읽기. 쓰기 속성은 불일치."""
    from autobridge_ai.core.parse_pdf import compare_rows

    code = TableRow(page=8, register="300001", address="0000h", name="V L1-N", format="INT32", note="Value weight: Volt*10")  # fmt: skip
    ai = code.model_copy(update={"unit": "V", "scale": "Value weight: Volt*10", "note": None, "access": "R"})  # fmt: skip
    assert compare_rows([code], [ai], [])[0].mismatches == []
    rw = ai.model_copy(update={"access": "RW"})
    assert compare_rows([code], [rw], [])[0].mismatches == ["access"]
    other = ai.model_copy(update={"unit": "A"})
    assert compare_rows([code], [other], [])[0].mismatches == ["unit"]
