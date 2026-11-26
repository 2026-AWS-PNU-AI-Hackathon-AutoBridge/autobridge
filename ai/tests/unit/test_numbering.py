"""문서의 번호 체계 규칙(core/numbering) · 6자리 Modicon · h 16진 · 단위 표기 — 다른 제조사 매뉴얼을 일반 규칙으로."""

from autobridge_ai.core.dictionary import get_dictionary
from autobridge_ai.core.numbering import Numbering, document_numbering
from autobridge_ai.core.parse_pdf import TableRow
from autobridge_ai.core.standardize import UNMAPPED, candidates, display_unit, standardize
from autobridge_ai.core.validate import number_system, parse_number

D = get_dictionary()


def test_six_digit_modicon_and_h_hex():
    """Carlo Gavazzi EM24: 300001 = 입력 0, 주소 칸은 0000h · 000Ah."""
    assert (
        parse_number("000Ah") == 10 and parse_number("2000H") == 8192 and parse_number("12") == 12
    )
    assert parse_number("h") is None and parse_number("Volt") is None
    assert number_system("300013", "000Ch") == (300013, 12, {4})
    assert number_system("400001", "0000h") == (400001, 0, {3, 6, 16})


def test_document_rules():
    """AcuRev: 주소만 + "(0x03 Read)", Rootech: 번호만 + "register에서 1을 빼서", 아무 말 없으면 3번 가정."""
    acurev = document_numbering(
        {4: "Real-Time Parameters (0x03 Read) 2000H 8192 2 Total Current A"}
    )
    assert (acurev.fc, acurev.one_based, acurev.page, acurev.assumed) == (3, False, 4, False)
    rootech = document_numbering({19: "Register 주소는 Modbus map의 register에서 1을 빼서 구한다.",
                                  31: "holding register로부터 읽기만 가능"})  # fmt: skip
    assert (rootech.fc, rootech.one_based, rootech.page) == (3, True, 19)
    inputs = document_numbering({2: "Function code 04: Read Input Registers"})
    assert (inputs.fc, inputs.assumed) == (4, False)
    both = document_numbering({1: "FC 3 holding register", 2: "FC 4 input register"})
    assert (both.fc, both.assumed) == (3, True) and "가정" in both.site_check()
    assert "8쪽" in Numbering(3, False, 8, "0x03 Read").site_check()


def test_resolve_one_sided_rows():
    rule = Numbering(3, True, 19, "register에서 1을 빼서")
    assert rule.resolve(None, "8192") == (40001 + 8192, 8192, {3, 6, 16})  # 주소만 (0부터)
    assert rule.resolve("700", None) == (40001 + 699, 699, {3, 6, 16})  # 번호만 (1부터)
    assert rule.resolve("40010", None) == (40010, 9, {3, 6, 16})  # 범위가 fc와 맞는 번호
    assert (
        Numbering(3, False, 1, "").resolve("700", None) is None
    )  # 1부터 센다는 말이 없으면 못 정함
    assert rule.resolve(None, None) is None
    assert rule.resolve(None, "12800") == (412801, 12800, {3, 6, 16})  # 9999 이상은 6자리 번호
    from autobridge_ai.core.validate import number_system

    assert number_system("412801", "12800") == (412801, 12800, {3, 6, 16})


def test_unit_spellings():
    """ABB · AcuRev 단위 표기: Volt · Watt · mA · VAr · No unit."""
    assert display_unit("Volt", D) == ("V", 1.0) and display_unit("Watt", D) == ("kW", 0.001)
    assert display_unit("mA", D) == ("A", 0.001) and display_unit("VAr", D) == ("kVAR", 0.001)
    assert display_unit("kvarh", D) == ("kVARh", 1.0) and display_unit("No unit", D) == (None, 1.0)
    row = TableRow(page=1, name="Phase Average Voltage", unit="Volt", format="Float32", access="R")
    assert candidates(row, D) == ["volt_avg"]


def test_standardize_uses_document_rule_and_marks_review(fake_bedrock):
    rows = [
        TableRow(
            page=4,
            row=5,
            address="8200",
            name="Phase Average Voltage",
            unit="V",
            format="Float32",
            access="R",
        ),
        TableRow(
            page=4,
            row=6,
            address="8208",
            name="Line Average Voltage",
            unit="V",
            format="Float32",
            access="R",
        ),
    ]

    def reply(kw):
        import json

        sent = json.loads(kw["messages"][0]["content"][0]["text"].split("<document>\n")[1].split("\n</document>")[0])  # fmt: skip
        return {"choices": [{"row": r["row"], "pointId": "volt_avg" if r["name"].startswith("Phase") else UNMAPPED} for r in sent]}  # fmt: skip

    plain = standardize(rows, client=fake_bedrock(reply))
    assert plain.points == [] and len(plain.unconfirmed) == 2  # 규칙 없이는 받지 않음 (TRAP 1)
    got = standardize(rows, client=fake_bedrock(reply), numbering=Numbering(3, False, 4, "(0x03 Read)"))  # fmt: skip
    volt = next(p for p in got.points if p.point_id == "volt_avg")
    assert (volt.source.fc, volt.source.register_, volt.source.address) == (3, 48201, 8200)
    assert volt.confidence == "review" and got.inferred == 2
    assert volt.evidence.text.startswith("8200 Phase Average Voltage")  # 근거는 원문 그대로


def test_rule_only_for_one_sided_tables(fake_bedrock):
    """대부분 번호 · 주소가 함께 적힌 표(GIMAC)에서 한쪽만 읽힌 줄은 규칙으로 메우지 않음 (읽기 실수)."""
    full = [TableRow(page=1, row=i, register=str(30001 + 2 * i), address=str(2 * i), name="x", unit="%", format="F004", access="R") for i in range(3)]  # fmt: skip
    stray = TableRow(
        page=6, row=9, address="531", name="Giga", unit="회", format="F038", access="R"
    )
    got = standardize([*full, stray], client=fake_bedrock(lambda kw: {}), numbering=Numbering(3, False, 0, "", assumed=True))  # fmt: skip
    assert got.inferred == 0 and [r.address for r, _ in got.unconfirmed] == ["531"]
