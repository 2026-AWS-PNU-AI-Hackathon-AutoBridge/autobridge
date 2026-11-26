"""Excel 표: parse_excel_manual → standardize → generate_profile (열 의미 · 셀 값으로 검사)."""

import json

import openpyxl

from autobridge_ai.contracts.message_models import Connection1 as Connection
from autobridge_ai.contracts.message_models import Device
from autobridge_ai.core.generate import generate_profile, plan_blocks
from autobridge_ai.core.parse_excel import parse_excel_manual
from autobridge_ai.core.parse_pdf import FIELDS
from autobridge_ai.core.standardize import standardize
from autobridge_ai.core.validate import errors


def workbook(tmp_path, rows: list[list]) -> str:
    wb = openpyxl.Workbook()
    for r in rows:
        wb.active.append(r)
    wb.save(path := tmp_path / "m.xlsx")
    return path


def columns(**cols):
    """AI 열 의미 답 (가짜)."""
    return lambda kw: {"columns": dict.fromkeys(FIELDS, -1) | cols}


def first_candidate(kw):
    """보기의 첫 후보를 고르는 가짜 표준화 답."""
    text = kw["messages"][0]["content"][0]["text"]
    sent = json.loads(text.split("<document>\n", 1)[1].split("\n</document>", 1)[0])
    return {"choices": [{"row": r["row"], "pointId": r["candidates"][0]["pointId"]} for r in sent]}


def draft(points, cells):
    return generate_profile(
        points,
        profile_id="prof_x",
        source_doc_hash="sha256:x",
        device=Device.model_validate(
            {"vendor": "X", "model": "M", "kind": "elec_meter", "docVersion": "1"}
        ),
        connection=Connection.model_validate(
            {
                "transport": "modbus_tcp",
                "host": "10.0.0.1",
                "port": 502,
                "slaveId": 1,
                "baud": None,
                "parity": None,
                "deviceInstance": None,
                "pollMs": 1000,
            }
        ),
        pages={},
        cells=cells,
    )


def test_confirmed_excel_rows_pass_rules_with_decimal_and_hex_addresses(tmp_path, fake_bedrock):
    path = workbook(
        tmp_path,
        [
            ["Register", "Address", "Name", "Units", "Data Type", "Access", "Notes"],
            [30001, 0, "Voltage", "V", "FLOAT32", "RO", None],
            [34097, "0x1000", "Current A", "A", "Float32", "RO", None],
            [
                30003,
                2,
                "Frequency",
                "Hz",
                None,
                "RO",
                "FLOAT32",
            ],  # 형식 칸은 비었고 비고에만 자료형
        ],
    )
    cols = columns(register=0, address=1, name=2, unit=3, format=4, access=5, note=6)
    parsed = parse_excel_manual(path, client=fake_bedrock(cols))
    got = standardize(parsed.rows, client=fake_bedrock(first_candidate))
    assert (got.skipped, got.unconfirmed) == ([], [])
    by = {p.source.register_: p for p in got.points}
    assert [
        (p.point_id, p.source.fc, p.source.address, p.source.type, p.source.count)
        for p in got.points
    ] == [
        ("volt_avg", 4, 0, "float32", 2),  # 주소 0도 빠지지 않음
        ("curr_a", 4, 4096, "float32", 2),  # 0x1000 → 4096, 'Current A'는 A상
        ("unclassified_30003", 4, 2, "uint16", 1),
    ]
    assert "0x1000" in by[34097].evidence.text  # 원문 그대로
    assert (by[30003].kind, by[30003].confidence) == ("unclassified", "review")
    result = draft(got.points, parsed.rows)
    assert (
        errors(result.issues) == []
    )  # 사전 필수 4개가 빠진 것은 확인 필요(매뉴얼에 없는 장비도 있음)
    assert {i.code: i.level for i in result.issues if i.point_id is None}["REQUIRED"] == "review"
    blocks = plan_blocks(result.profile.points)
    assert [(b.fc, b.start, b.count, b.point_ids) for b in blocks] == [
        (4, 0, 2, ("volt_avg",)),
        (4, 4096, 2, ("curr_a",)),
    ]  # 형식 칸이 빈 30003은 묶음 밖
    mine = {i.code: i.level for i in result.issues if i.point_id == "unclassified_30003"}
    assert mine["FORMAT"] == "review" and "READ_BLOCK" not in mine


def test_unconfirmed_numbering_keeps_raw_and_reason_out_of_blocks(tmp_path, fake_bedrock):
    """번호만(3000 — 코일인지 1부터 센 레지스터인지 모름) · 주소만(0x1000 · 0 — 읽기 명령 모름)인 줄은
    빠뜨리지 않고 원문 · 사유를 남기며 Point · 읽기 묶음은 만들지 않음."""
    numbered = workbook(tmp_path, [["Register", "Name", "Units", "Data Type", "Access"], [3000, "Current A", "A", "FLOAT32", "RO"]])  # fmt: skip
    parsed = parse_excel_manual(numbered, client=fake_bedrock(columns(register=0, name=1, unit=2, format=3, access=4)))  # fmt: skip
    got = standardize(parsed.rows, client=fake_bedrock(first_candidate))
    assert got.points == [] and [(r.register_, r.name) for r, _ in got.unconfirmed] == [("3000", "Current A")]  # fmt: skip
    assert "3000만 있고 주소 칸이 없어" in got.unconfirmed[0][1]

    addressed = workbook(tmp_path, [["Addr", "Description", "Unit"], ["0x1000", "I", "A"], [0, "Voltage", "V"]])  # fmt: skip
    parsed = parse_excel_manual(addressed, client=fake_bedrock(columns(address=0, name=1, unit=2)))
    got = standardize(parsed.rows, client=fake_bedrock(first_candidate))
    assert got.points == [] and got.skipped == []
    assert [(r.address, why) for r, why in got.unconfirmed] == [
        ("0x1000", "주소 0x1000만 있고 매뉴얼 번호가 없어 읽기 명령(fc)을 정하지 못했습니다"),
        ("0", "주소 0만 있고 매뉴얼 번호가 없어 읽기 명령(fc)을 정하지 못했습니다"),
    ]
