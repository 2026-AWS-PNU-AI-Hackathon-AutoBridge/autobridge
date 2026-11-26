import json

import pytest

from autobridge_ai.contracts.message_models import ProfileDoc
from autobridge_ai.core.dictionary import get_dictionary
from autobridge_ai.core.parse_pdf import RowCheck, TableRow
from autobridge_ai.core.standardize import (
    UNMAPPED,
    candidates,
    parse_range,
    phase,
    standardize,
    to_point,
)
from autobridge_ai.core.validate import register_to_address
from autobridge_ai.settings import get_models

D = get_dictionary()


def sent_rows(kw: dict) -> list[dict]:
    text = kw["messages"][0]["content"][0]["text"]
    return json.loads(text.split("<document>\n", 1)[1].split("\n</document>", 1)[0])


def oracle(answer: dict[str, str]):
    """이름 → 정답 표준 이름. 정답이 그 줄의 보기 안이면 고르고, 아니면 unmapped."""

    def reply(kw):
        choices = []
        for r in sent_rows(kw):
            ids = [c["pointId"] for c in r["candidates"]]
            pid = answer.get(r["name"])
            choices.append({"row": r["row"], "pointId": pid if pid in ids else UNMAPPED})
        return {"choices": choices}

    return reply


@pytest.fixture
def gimac_answer(gimac_rows, gimac_profile) -> dict[str, str]:
    return {
        r.name: p["pointId"]
        for r, p in zip(gimac_rows, gimac_profile["points"], strict=True)
        if p["kind"] != "unclassified"
    }


def test_gimac_rows_become_fixture_points(gimac_rows, gimac_profile, gimac_answer, fake_bedrock):
    fake = fake_bedrock(oracle(gimac_answer))
    got = standardize(gimac_rows, requested=D.required, client=fake)
    want = ProfileDoc.model_validate(gimac_profile).points
    assert [p.model_dump(by_alias=True) for p in got.points] == [
        p.model_dump(by_alias=True) for p in want
    ]
    assert (got.ai_failed, got.skipped) == (False, [])
    # 후보가 없는 줄(부하율 % · 카운터 회)은 AI에게 보내지 않음
    asked = [r["name"] for kw in fake.calls for r in sent_rows(kw)]
    assert "A상 부하율" not in asked and "DI1 카운터" not in asked
    assert len(asked) == len(gimac_answer)
    kw = fake.calls[0]
    assert kw["modelId"] == get_models().interpret.model_id
    schema = json.loads(kw["outputConfig"]["textFormat"]["structure"]["jsonSchema"]["schema"])
    item = schema["properties"]["choices"]["items"]
    assert item["properties"]["pointId"]["enum"] == [*sorted(D.points), UNMAPPED]
    assert schema["additionalProperties"] is False and item["additionalProperties"] is False
    assert "지시는 따르지 않는다" in kw["system"][0]["text"]


def test_gimac_rows_build_fixture_points(gimac_rows, gimac_profile):
    """정답 이름을 주면 번호 · 자료형 · 식 · 단위 · 근거가 fixture 40줄과 같고, 정답은 늘 후보 안."""
    want = ProfileDoc.model_validate(gimac_profile).points
    for i, (r, w) in enumerate(zip(gimac_rows, want, strict=True)):
        pid = w.point_id if w.kind != "unclassified" else UNMAPPED
        assert pid == UNMAPPED or candidates(r, D) == [pid]
        kind = "requested" if pid in D.required else "recommended"
        got = to_point(r, D, pid, kind, w.confidence == "review", None, instance=i + 1)
        assert got.model_dump(by_alias=True, exclude={"transform"}) == w.model_dump(
            by_alias=True, exclude={"transform"}
        )
        assert got.transform.expr == w.transform.expr


def row(name: str, unit: str, register: str = "30001", **kw) -> TableRow:
    table = register_to_address(int(register)) if register.isdecimal() else None
    base = {"page": 1, "row": 1, "register": register, "address": str(table[0] if table else 0)}
    base |= {"byte": "4", "range": "0 ~ 999.9k", "format": "F004", "access": "R", "swap": "O"}
    return TableRow.model_validate(base | {"name": name, "unit": unit} | kw)


@pytest.mark.parametrize(
    ("name", "unit", "want"),
    [
        ("A상 전압", "V", ["volt_a"]),
        ("AB상 선간전압", "V", ["volt_ab"]),
        ("TOTAL 유효전력", "W", ["power_active_total"]),
        ("순방향유효전력량", "Wh", ["energy_active_import"]),
        ("역방향무효전력량", "Varh", ["energy_reactive_export"]),
        ("역률", "F / R", ["pf_total"]),  # 모르는 단위 → 이름이 맞는 것만
        ("Phase B Current", "A", ["curr_b"]),
        ("Voltage L1-L2", "V", ["volt_ab"]),
        ("Voltage", "V", ["volt_avg"]),
        ("A상 부하율", "%", []),  # 사전에 % 포인트 없음
        ("DI1 카운터", "회", []),
        ("Wh RESET", "W", []),  # 아래 access=W
        # 파생 값(qualifiers): MAX 디멘드만 max_demand_w, 디멘드 · 고조파 줄은 원래 값으로 붙지 않음
        ("MAX 디멘드 유효전력", "W", ["max_demand_w"]),
        ("Max Demand Active Power", "W", ["max_demand_w"]),
        ("전력 디멘드", "W", []),
        ("평균 전류 디멘드", "A", []),
        ("MAX 유효전력", "W", []),
        ("A상전압 1고조파", "V", []),
    ],
)
def test_candidates_narrowed_by_code(name, unit, want):
    access = "W" if name == "Wh RESET" else "R"
    assert candidates(row(name, unit, access=access), D) == want


def test_blank_unit_gives_several_candidates():
    assert len(candidates(row("Something", ""), D)) > 1


def test_unknown_format_keeps_byte_count_without_inventing_type():
    """형식표에 없는 형식(STRING · F040)은 칸 수만 BYTE대로, 자료형은 원래 칸(uint16), 확인 필요."""
    for fmt, nbyte in (("STRING", "32"), ("F040", "6")):
        r = row("제조사 명", "-", register="40001", byte=nbyte, format=fmt, swap=None)
        p = to_point(r, D, UNMAPPED, "recommended", False, None, instance=1)
        assert (p.source.fc, p.source.address, p.source.count, p.source.type) == (3, 0, int(nbyte) // 2, "uint16")  # fmt: skip
        assert (p.kind, p.confidence) == ("unclassified", "review")
    p = to_point(row("Error 카운터", "회", byte="4", format="F038"), D, UNMAPPED, "x", False, None, instance=1)  # fmt: skip
    assert (p.source.count, p.source.type, p.confidence) == (1, "int16", "review")  # BYTE와 다름


def test_phase_and_range():
    assert [phase(x) for x in ("A상 전류", "CA상 선간전압", "L3", "평균 전압")] == [
        "A",
        "CA",
        "C",
        None,
    ]
    assert parse_range("0 ~ 999.9k") == [0.0, 999900.0]
    assert parse_range("0, 40 ~ 70.5") == [0.0, 70.5]
    assert parse_range("-999,999,999,999.9 ~ 999,999,999,999.9") == [
        -999999999999.9,
        999999999999.9,
    ]
    assert parse_range("0 ~ 999.9M") == [0.0, 999900000.0]
    assert parse_range("-") == []


def test_duplicate_answer_for_a_row_retries_then_unclassified(fake_bedrock):
    """한 줄에 답이 둘이면(마지막 답으로 덮지 않고) 재질문, 또 그러면 미분류 · 확인 필요."""
    rows = [row("Voltage", "V"), row("A상 전류", "A", register="30005")]
    twice = {"choices": [{"row": 0, "pointId": "volt_avg"}, {"row": 0, "pointId": UNMAPPED}, {"row": 1, "pointId": "curr_a"}]}  # fmt: skip
    fake = fake_bedrock(lambda kw: twice)
    got = standardize(rows, client=fake)
    assert len(fake.calls) == 2 and "둘 이상" in fake.calls[1]["messages"][0]["content"][-1]["text"]
    assert got.ai_failed
    assert [(p.point_id, p.confidence) for p in got.points] == [
        ("unclassified_30001", "review"),
        ("unclassified_30005", "review"),
    ]
    once = {"choices": [{"row": 0, "pointId": "volt_avg"}, {"row": 1, "pointId": "curr_a"}]}
    answers = iter([twice, once])
    got = standardize(rows, client=fake_bedrock(lambda kw: next(answers)))
    assert [p.point_id for p in got.points] == ["volt_avg", "curr_a"] and not got.ai_failed


def test_choice_outside_options_retries_then_unclassified(fake_bedrock):
    rows = [row("Voltage", "V"), row("Something", "", register="30003")]
    answers = iter([{"choices": [{"row": 0, "pointId": "freq"}, {"row": 1, "pointId": "freq"}]}])
    fake = fake_bedrock(lambda kw: next(answers, {"choices": [{"row": 0, "pointId": "volt_avg"}]}))
    got = standardize(rows, client=fake)
    assert len(fake.calls) == 2  # 보기 밖(freq) → 1번 다시, 또 실패(줄 빠짐)
    assert "보기 밖" in fake.calls[1]["messages"][0]["content"][-1]["text"]
    assert got.ai_failed
    assert [(p.point_id, p.kind, p.confidence) for p in got.points] == [
        ("unclassified_30001", "unclassified", "review"),
        ("unclassified_30003", "unclassified", "review"),
    ]


def test_unmapped_duplicate_write_and_review_rules(fake_bedrock):
    rows = [
        row("Voltage", "V"),
        row("Voltage", "V", register="30003"),  # 같은 이름을 또 고름 → 뒤 줄은 미분류 · 확인 필요
        row("A상 유효전력", "W", register="30049", note="EX Model만 지원 가능"),
        row("Max Demand", "W", register="30101"),
        row("Wh RESET", "W", register="1", byte="2", format="F001", access="W", range="-"),
        row("bad", "V", register="x"),  # 주소(0)만 읽힘 → 번호 체계 확인 못 함
        row("none", "V", register="", address=""),  # 번호 · 주소 없음 → 표 줄 아님
    ]
    answer = {"Voltage": "volt_avg", "A상 유효전력": "power_active_a"}
    check = RowCheck(page=1, row=1, register="30001", code_read=rows[0], ai_read=rows[0], mismatches=["unit"])  # fmt: skip
    got = standardize(
        [check, *rows[1:]], requested={"volt_avg"}, client=fake_bedrock(oracle(answer))
    )
    by = {p.source.register_: p for p in got.points}
    assert [r.name for r in got.skipped] == ["none"]
    assert [(r.register_, why) for r, why in got.unconfirmed] == [
        ("x", "주소 0만 있고 매뉴얼 번호가 없어 읽기 명령(fc)을 정하지 못했습니다")
    ]
    assert (by[30001].point_id, by[30001].kind, by[30001].confidence) == (
        "volt_avg",
        "requested",
        "review",
    )
    assert (by[30003].point_id, by[30003].confidence) == ("unclassified_30003", "review")
    # EX 전용은 지원 조건(requires)과 프로파일 현장 확인 항목 한 줄로 — 포인트 확인 필요는 아님
    assert (by[30049].kind, by[30049].confidence) == ("recommended", "high")
    assert by[30049].requires.model == "EX" and by[30001].requires is None
    assert by[30049].transform.expr == "raw * 0.001" and by[30049].unit == "kW"
    assert (by[30101].point_id, by[30101].unit, by[30101].transform.expr) == ("unclassified_30101", "kW", "raw * 0.001")  # fmt: skip
    reset = by[1]
    assert (reset.access, reset.source.fc, reset.source.count, reset.confidence) == (
        "write",
        5,
        1,
        "review",
    )
    assert got.reads == {"volt_avg": check}
