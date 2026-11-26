"""다른 제조사 표 줄의 표준화 규칙 — 단위 · 배율 · 자료형 · 상 · 표 제목 · 예약 칸 · 확신 조건 · 워드 순서 (매뉴얼 없이)."""

import json

import pytest

from autobridge_ai.contracts.message_models import Connection1 as Connection
from autobridge_ai.contracts.message_models import Device, ProfileDoc
from autobridge_ai.core.dictionary import get_dictionary
from autobridge_ai.core.generate import generate_profile, plan_blocks
from autobridge_ai.core.notation import WordOrder
from autobridge_ai.core.numbering import Numbering
from autobridge_ai.core.parse_pdf import TableRow
from autobridge_ai.core.standardize import (
    UNMAPPED,
    candidates,
    is_block,
    is_reserved,
    pages_with_candidates,
    phase,
    row_scale,
    row_type,
    row_unit,
    row_words,
    standardize,
)
from autobridge_ai.core.validate import errors

D = get_dictionary()


def em24(register: str, address: str, name: str, fmt: str = "INT32", note: str | None = None, words="2"):  # fmt: skip
    return TableRow(page=8, row=1, register=register, address=address, words=words, name=name, format=fmt, note=note)  # fmt: skip


@pytest.mark.parametrize(
    ("text", "want"),
    [
        ("V L1-N", "A"),
        ("V L3-L1", "CA"),
        ("L1-L3", "CA"),
        ("LINE VOLTAGE L1-2", "AB"),
        ("Line AB Voltage", "AB"),
        ("Voltage Van", "A"),
        ("Voltage Vbc", "BC"),
        ("Current Ic", "C"),
        ("Active power Pb", "B"),
        ("Apparent power VA", None),  # 단위 VA는 상이 아님
        ("Phase Average Voltage", None),
        ("∑ V L-N", None),
    ],
)
def test_phase_spellings(text, want):
    assert phase(text) == want


def test_row_facts_from_scattered_cells():
    """단위가 이름 앞(V L1-N) · 설명 글(단위: kW) · 배율 표기(Volt*10)에 있고, 레지스터 수는 워드 열 · 범위 표기에서."""
    volt = em24("300001", "0000h", "V L1-N", note="Value weight: Volt*10")
    assert (row_unit(volt, D), row_scale(volt).factor, row_type(volt), row_words(volt)) == ("V", 0.1, "int32", 2)  # fmt: skip
    rootech = TableRow(page=111, register="66", name="Active power Ptot", format="Float32", access="PR", note="삼상의 유효전력 총합. 단위: kW")  # fmt: skip
    assert (row_unit(rootech, D), row_scale(rootech), row_type(rootech)) == ("kW", None, "float32")
    abb = TableRow(page=1, register="5B00", address="23296", name="Voltage L1-N", unit="V", scale="0.1", format="Unsigned", words="2")  # fmt: skip
    assert (row_scale(abb).factor, row_type(abb)) == (0.1, "uint32")
    acuvim = TableRow(page=3, register="4000H-4001H", address="16384-16385", name="Frequency", unit="Hz", format="Float")  # fmt: skip
    assert (row_words(acuvim), row_type(acuvim)) == (2, "float32")
    hz = em24("300056", "0037h", "Hz", fmt="INT16", note="Value weight: Hz*10", words="1")
    assert (row_unit(hz, D), row_scale(hz).factor) == ("Hz", 0.1)
    assert (
        row_unit(TableRow(page=1, unit="-", name="Wh RESET"), D) == "-"
    )  # '-'는 단위 없음으로 적은 값


def test_candidates_use_section_and_unit_from_name():
    assert candidates(em24("300001", "0000h", "V L1-N", note="Value weight: Volt*10"), D) == [
        "volt_a"
    ]
    assert candidates(em24("300013", "000Ch", "A L1", note="Value weight: Ampere*1000"), D) == [
        "curr_a"
    ]
    total = TableRow(page=9, register="2000H", address="8192", name="Total Current", unit="A", format="Float32", access="R")  # fmt: skip
    assert candidates(total, D) == ["curr_avg"]
    # 표 제목(시트 이름)이 'Max Min'이면 파생 값 — 원래 값 후보가 아님
    assert candidates(total.model_copy(update={"section": "Max Min"}), D) == []
    rw = total.model_copy(update={"access": "RW"})
    assert (
        candidates(rw, D) == ["curr_avg"] and pages_with_candidates([rw]) == set()
    )  # 읽기/쓰기 줄은 설정값 쪽
    delivered = TableRow(page=1, register="88", name="Delivered kWh", unit="kWh", format="Int32", access="PR", note="삼상의 송전 유효전력량")  # fmt: skip
    assert candidates(delivered, D) == ["energy_active_export"]  # 설명 글의 송전 = 역방향


def test_reserved_rows():
    assert is_reserved(em24("300019", "0012h", "", note="Reserved"))
    assert is_reserved(TableRow(page=1, name="Reserved, don’t use"))
    assert not is_reserved(em24("300001", "0000h", "V L1-N"))


def test_block_rows():
    """맵 요약('11101 – 11200 Voltage data') · 배열('31353 – 31472' Float32) 줄은 한 값이 아님. 2칸 범위 Float는 값."""
    summary = TableRow(page=106, register="11101 – 11200", name="Voltage data", access="PR")
    array = TableRow(page=107, register="31353 – 31472", name="1-cycle RMS", format="Float32 (60)")
    value = TableRow(page=3, register="4000H-4001H", name="Frequency", format="Float")
    assert is_block(summary) and is_block(array) and not is_block(value)
    assert not is_block(em24("300001", "0000h", "V L1-N"))


def test_row_overlapping_earlier_cells_is_skipped(fake_bedrock):
    """같은 기준 번호를 쓰는 다른 모드 표(1P2F)의 줄이 앞 표(3P) 값의 칸과 겹치면 포인트로 만들지 않음."""
    rule = Numbering(3, True, 190, "register에서 1을 빼서")
    kwh = TableRow(page=111, row=1, register="86", base=11201, name="Received kWh", format="Int32", access="PR", note="단위: kWh")  # fmt: skip
    other = TableRow(page=114, row=1, register="87", base=11201, name="Delivered kVARh", format="Int32", access="PR", note="송전 무효전력량. 단위: kVARh")  # fmt: skip
    got = standardize([kwh, other], client=fake_bedrock(_choose({"Received kWh": "energy_active_import"})), numbering=rule)  # fmt: skip
    assert [p.source.address for p in got.points] == [11286] and got.skipped == [other]


def _choose(answer):
    def reply(kw):
        text = kw["messages"][0]["content"][0]["text"]
        sent = json.loads(text.split("<document>\n", 1)[1].split("\n</document>", 1)[0])
        return {"choices": [{"row": r["row"], "pointId": answer.get(r["name"], UNMAPPED)} for r in sent]}  # fmt: skip

    return reply


def test_standardize_generic_table(fake_bedrock):
    """EM24 꼴: Modicon 6자리 + 16진 주소, 배율 문장, 워드 순서 문서 규칙, 예약 칸, 평균 말이 없는 시스템 값은 확인 필요."""
    rows = [
        em24("300001", "0000h", "V L1-N", note="Value weight: Volt*10"),
        em24("300019", "0012h", "", note="Reserved"),
        em24("300037", "0024h", "∑ V L-N", note="Value weight: Volt*10"),
        em24("300063", "003Eh", "kWh(+) TOT", note="Value weight: kWh*10"),
        em24("300056", "0037h", "Hz", fmt="INT16", note="Value weight: Hz*10", words="1"),
    ]
    answer = {"V L1-N": "volt_a", "∑ V L-N": "volt_avg", "kWh(+) TOT": "energy_active_import", "Hz": "freq"}  # fmt: skip
    order = WordOrder("CDAB", 7, "the word order is LSW-> MSW")
    got = standardize(rows, client=fake_bedrock(_choose(answer)), word_order=order)
    by = {p.point_id: p for p in got.points}
    assert [r.note for r in got.skipped] == ["Reserved"]
    va = by["volt_a"]
    assert (va.source.fc, va.source.address, va.source.type, va.source.word_order) == (4, 0, "int32", "CDAB")  # fmt: skip
    assert (va.transform.expr, va.unit, va.confidence) == ("raw * 0.1", "V", "high")
    assert by["volt_avg"].confidence == "review"  # ∑(시스템) — 평균이라는 말이 없음
    assert (by["energy_active_import"].transform.expr, by["energy_active_import"].confidence) == ("raw * 0.1", "high")  # fmt: skip
    assert (by["freq"].source.word_order, by["freq"].source.count) == ("ABCD", 1)  # 1칸은 순서 없음
    draft = generate_profile(
        got.points,
        profile_id="prof_x",
        source_doc_hash="sha256:x",
        device=Device.model_validate(
            {"vendor": "", "model": "EM24", "kind": "elec_meter", "docVersion": ""}
        ),
        connection=Connection.model_validate(
            {
                "transport": "modbus_tcp",
                "host": "h",
                "port": 502,
                "slaveId": 1,
                "baud": None,
                "parity": None,
                "deviceInstance": None,
                "pollMs": 1000,
            }
        ),
        pages={
            8: "300001 0000h 2 V L1-N INT32\nValue weight: Volt*10\n300037 0024h 2 ∑ V L-N INT32\n"
            "300056 0037h 1 Hz INT16 Value weight: Hz*10\n300063 003Eh 2 kWh(+) TOT INT32 Value weight: kWh*10"
        },
    )
    assert errors(draft.issues) == []  # 흩어진 칸도 낱말로 근거 확인 · 필수 값 없음은 확인 필요
    assert [b.point_ids for b in plan_blocks(draft.profile.points)] == [("volt_a",), ("volt_avg",), ("freq",), ("energy_active_import",)]  # fmt: skip
    ProfileDoc.model_validate(draft.profile.model_dump(by_alias=True))


def test_standardize_offset_table_and_hex_dec_columns(fake_bedrock):
    """Rootech Offset 표(기준 번호 11201) + 1부터 센 번호 규칙 · ABB Hex/Dec 두 열(숫자로 저장된 5000)."""
    rule = Numbering(3, True, 190, "register에서 1을 빼서 구한다")
    ia = TableRow(page=110, row=1, register="0", base=11201, name="Current Ia", format="Float32", access="PR", note="A상 전류. 단위: A")  # fmt: skip
    got = standardize([ia], client=fake_bedrock(_choose({"Current Ia": "curr_a"})), numbering=rule)
    p = got.points[0]
    # 읽기 명령 · 1부터 센 번호를 모두 문서 문장으로 확인 → 확인 필요 아님 (현장 확인 항목에는 남음)
    assert (p.point_id, p.source.address, p.source.fc, p.confidence) == ("curr_a", 11200, 3, "high")
    assert got.inferred == 1
    # 문장 없이 관례로 가정
    guess = Numbering(3, False, 0, "", assumed=True, one_based_assumed=True)
    got = standardize([ia], client=fake_bedrock(_choose({"Current Ia": "curr_a"})), numbering=guess)
    assert (got.points[0].source.address, got.points[0].confidence) == (11200, "review")
    abb = [
        TableRow(
            page=1,
            row=3,
            register="5000",
            address="20480",
            name="Active energy - import",
            unit="kWh",
            scale="0.01",
            format="UINT64",
            words="4",
        ),
        TableRow(
            page=1,
            row=6,
            register="500C",
            address="20492",
            name="Reactive energy - import",
            unit="kvarh",
            scale="0.01",
            format="UINT64",
            words="4",
        ),
    ]
    got = standardize(abb, client=fake_bedrock(_choose({"Active energy - import": "energy_active_import"})),
                      numbering=Numbering(3, False, 0, "", assumed=True))  # fmt: skip
    e = got.points[0]
    assert (e.source.address, e.source.type, e.source.count, e.transform.expr) == (20480, "uint64", 4, "raw * 0.01")  # fmt: skip
    assert e.confidence == "review" and got.inferred == 2  # 읽기 명령(fc)이 문서에 없어 가정
