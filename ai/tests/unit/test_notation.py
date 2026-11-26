"""표기 해석(core/notation) — 제조사마다 다른 자료형 · 속성 · 배율 · 단위 · 워드 순서 · 주소 표기."""

import pytest

from autobridge_ai.core.notation import (
    address_span,
    document_word_order,
    has_hex_mark,
    leading_unit,
    parse_access,
    parse_address,
    parse_scale,
    parse_type,
    type_tokens,
    unit_in_text,
)


@pytest.mark.parametrize(
    ("text", "words", "want"),
    [
        ("UINT 16", None, "uint16"),
        ("INT32", None, "int32"),
        ("Float32 (Float)", None, "float32"),
        ("IEEE754 SP", None, "float32"),
        ("Unsigned Long", None, "uint32"),
        ("Signed Long ( S )", None, "int32"),
        ("INT16U", None, "uint16"),
        ("Dword", None, "uint32"),
        ("Double", None, "float64"),
        ("UInt64", None, "uint64"),
        ("Unsigned", 2, "uint32"),  # 크기는 같은 줄의 레지스터 수로
        ("Signed", 4, "int64"),
        ("Unsigned", 3, None),
        ("Unsigned", None, None),
        ("String", None, None),
        ("4* UInt8", None, None),
        ("F004", None, None),  # 형식표 암호는 validate.FORMAT_TYPES가
    ],
)
def test_parse_type(text, words, want):
    assert parse_type(text, words) == want


def test_type_tokens_prefers_explicit_names():
    """숫자가 든 이름 · 암호가 있으면 일반 낱말('Real-time' · 'Single phase')은 자료형으로 보지 않음."""
    assert type_tokens("300001 0000h 2 V L1-N INT32 Value weight") == {"int32"}
    assert type_tokens("UINT32 Unsigned Long / 형식 원문: Unsigned Long") == {"uint32"}
    assert type_tokens("Real-time voltage Float32") == {"float32"}
    assert type_tokens("Single phase voltage UINT 16") == {"uint16"}
    assert type_tokens("Voltage Float") == {"float32"}  # 다른 이름이 없으면 일반 낱말도
    assert type_tokens("30001 0 4 평균 전압 V F004 R O") == set()


@pytest.mark.parametrize(
    ("text", "want"),
    [
        ("R", "read"),
        ("RO", "read"),
        ("PR", "read"),  # private read
        ("Read", "read"),
        ("PRW", "read_write"),
        ("R/W", "read_write"),
        ("Read/Write", "read_write"),
        ("W", "write"),
        ("PW", "write"),
        ("Write only", "write"),
        ("-", None),
        ("", None),
        ("Status", None),
    ],
)
def test_parse_access(text, want):
    assert parse_access(text) == want


@pytest.mark.parametrize(
    ("text", "factor", "unit", "assumed"),
    [
        ("Value weight: Volt*10", 0.1, "Volt", False),  # 값이 V의 10배로 들어옴
        ("Ampere*1000", 0.001, "Ampere", False),
        ("PF*1000", 0.001, "PF", False),
        ("kWh*10", 0.1, "kWh", False),
        ("0.01", 0.01, None, False),  # 배율 칸에 수만
        ("Resolution: 0.01", 0.01, None, False),
        ("Scale 0.1", 0.1, None, False),
        ("x10", 10.0, None, False),
        ("/100", 0.01, None, False),
        ("U=Rx*(PT1/PT2)/10", 0.1, None, True),  # PT · CT 비율은 1로 두고 가정 표시
        ("I=Rx*(CT1/CT2)/1000", 0.001, None, True),
    ],
)
def test_parse_scale(text, factor, unit, assumed):
    got = parse_scale(text)
    assert got is not None
    assert (got.factor, got.unit, got.assumed) == pytest.approx((factor, unit, assumed))


@pytest.mark.parametrize("text", ["Volt", "Max 10", "", None, "Phase sequence"])
def test_parse_scale_unknown(text):
    assert parse_scale(text) is None


def test_units_in_text():
    assert unit_in_text("A상의 상전압. 단위: V") == "V" and unit_in_text("Unit: kWh") == "kWh"
    assert unit_in_text("상전압") is None
    known = {"V": 1, "kWh": 1, "A": 1}
    assert leading_unit("V L1-N", known) == "V" and leading_unit("kWh(+) TOT", known) == "kWh"
    assert leading_unit("Voltage L1", known) is None and leading_unit("V", known) is None


def test_document_word_order():
    """워드 순서 문장 (바이트 순서 MSB/LSB 문장 · 설정 보기 목록은 보지 않음). 서로 다르면 고르지 않음."""
    em24 = {7: "the byte order (inside the single word) is MSB->LSB. In INT32, UINT32\nformats, the word order is LSW-> MSW."}  # fmt: skip
    got = document_word_order(em24)
    assert (got.order, got.page) == ("CDAB", 7)
    rootech = {
        30: "Data Type Description Word Length Word Endian\nUInt32 Unsigned 32-bit 2 Big-Endian 2",
        66: "Word order setup register\n0: Big endian (최상위 워드가 더 낮은 주소)\n1: Little endian",
    }
    assert document_word_order(rootech).order == "ABCD"
    acurev = {3: "32-bit numeric values: high-order register first, then low-order register."}
    assert document_word_order(acurev).order == "ABCD"
    assert (
        document_word_order({1: "Float32 word order: LSW first", 2: "Int32 big-endian word"})
        is None
    )
    assert document_word_order({1: "Modbus is big-endian"}) is None  # 워드 말이 없음


@pytest.mark.parametrize(
    ("text", "hexcol", "want", "span", "mark"),
    [
        ("300001", False, 300001, None, False),
        ("0000h", False, 0, None, True),
        ("000Ah", False, 10, None, True),
        ("2000H", False, 8192, None, True),
        ("0x1F", False, 31, None, True),
        ("500C", False, None, None, True),
        ("500C", True, 0x500C, None, True),
        ("5000", True, 0x5000, None, False),  # 16진 열에 숫자로 저장된 칸
        ("4000H-4001H", False, 0x4000, 2, True),
        ("16384-16385", False, 16384, 2, False),
        ("11101 – 11102", False, 11101, 2, False),
        ("Volt", False, None, None, False),
    ],
)
def test_addresses(text, hexcol, want, span, mark):
    assert parse_address(text, hexcol) == want
    assert address_span(text, hexcol) == span
    assert has_hex_mark(text) is mark
