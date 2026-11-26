"""GIMAC 초안 규칙 검사 error 0 — fixture 40줄 + 실제 5쪽(30521~) · 6쪽 쪽 글자와 코드 추출 표 줄.

설정 · 정보 칸(F217~F225 · F040 · F041 · STRING)과 줄바꿈된 칸(31003 · 41004 등)이 섞인 실제 쪽에서
가짜 표준화 응답(fixture 정답, 그 밖은 unmapped)으로 만든 초안이 error 없이 나오는지 봅니다.
"""

import json
from pathlib import Path

import pytest

from autobridge_ai.contracts.message_models import ProfileDoc
from autobridge_ai.core.dictionary import get_dictionary
from autobridge_ai.core.generate import generate_profile, is_readable, plan_blocks
from autobridge_ai.core.parse_pdf import TableRow
from autobridge_ai.core.standardize import UNMAPPED, standardize
from autobridge_ai.core.validate import errors

REAL = json.loads((Path(__file__).parents[1] / "fixtures/gimac_p5_6.json").read_text("utf-8"))


def test_gimac_draft_has_no_errors(gimac_rows, gimac_profile, gimac_pages, fake_bedrock):
    known = {r.register_ for r in gimac_rows}
    rows = gimac_rows + [TableRow.model_validate(r) for r in REAL["rows"] if r["register"] not in known]  # fmt: skip
    # 사전 이름 · 단위와 맞지만 형식표에 없는 형식(F040) → AI에 보내지 않고 미분류 · 읽지 않음
    fake = ["41025", "1024", "4", "주파수", "0", "~", "70.5", "Hz", "F040", "R"]
    rows.append(TableRow(page=6, row=46, **dict(zip(("register", "address", "byte", "name", "range", "unit", "format", "access"), [*fake[:4], " ".join(fake[4:7]), *fake[7:]], strict=True))))  # fmt: skip
    asked: list[int] = []
    answer = {p["source"]["register"]: p["pointId"] for p in gimac_profile["points"]}

    def reply(kw):
        text = kw["messages"][0]["content"][0]["text"]
        sent = json.loads(text.split("<document>\n", 1)[1].split("\n</document>", 1)[0])
        ids = {i: int(rows[i].register_) for i in range(len(rows))}
        asked.extend(ids[r["row"]] for r in sent)
        pick = lambda r: answer.get(ids[r["row"]], UNMAPPED)  # noqa: E731
        return {"choices": [{"row": r["row"], "pointId": pick(r) if pick(r) in {c["pointId"] for c in r["candidates"]} else UNMAPPED} for r in sent]}  # fmt: skip

    got = standardize(rows, requested=get_dictionary().required, client=fake_bedrock(reply))
    assert len(got.points) == 87 and got.skipped == []  # 40 + 실제 쪽에만 있는 46줄 + F040 주파수
    assert 41025 not in asked and 30031 in asked
    d = ProfileDoc.model_validate(gimac_profile)
    pages = {1: gimac_pages[1]} | {int(n): t for n, t in REAL["pages"].items()}
    pages[6] += "\n" + " ".join(fake)
    draft = generate_profile(
        got.points,
        profile_id=d.profile_id,
        source_doc_hash=d.source_doc_hash,
        device=d.device,
        connection=d.connection,
        pages=pages,
    )
    assert errors(draft.issues) == []
    unread = {
        p.source.register_
        for p in draft.profile.points
        if p.access == "read" and not is_readable(p)
    }
    assert unread == {40001, 40017, 40033, 40038, 40054, 40065, 40071, 40076, 41012, 41015, 41017, 41019, 41025}  # fmt: skip
    review = {(i.point_id, i.code) for i in draft.issues}
    assert review == {(f"unclassified_{r}", "FORMAT") for r in unread}  # 읽지 않는 칸만 review
    in_blocks = {pid for b in plan_blocks(draft.profile.points) for pid in b.point_ids}
    assert not {f"unclassified_{r}" for r in unread} & in_blocks
    assert {p.point_id for p in draft.profile.points if p.source.register_ in (31003, 41004, 41023)} <= in_blocks  # fmt: skip


@pytest.mark.parametrize(
    ("fmt", "kind", "read", "level"),
    [
        ("F004", "recommended", True, None),  # 알려진 형식 → 읽음
        ("", "unclassified", False, "review"),  # 형식 누락 → 자료형을 확인 못 해 읽지 않음
        ("F040", "unclassified", False, "review"),  # 알 수 없는 형식 → 읽지 않음
    ],
)
def test_format_decides_read_blocks(gimac_profile, gimac_pages, fmt, kind, read, level):
    """주파수 줄(30031)의 형식만 바꿔 표준화 → 초안: 형식 누락 · 모르는 형식은 미분류 · 묶음 밖 · FORMAT review."""
    line = f"30031 30 4 주파수 0, 40 ~ 70.5 Hz {fmt} R O".replace("  ", " ")
    row = TableRow(page=1, row=30, register="30031", address="30", byte="4", name="주파수", range="0, 40 ~ 70.5", unit="Hz", format=fmt, access="R", swap="O")  # fmt: skip
    pick = {"choices": [{"row": 0, "pointId": "freq"}]}
    (p,) = standardize([row], client=_Fixed(pick)).points
    assert (p.kind, p.source.address) == (kind, 30)
    others = [
        q for q in ProfileDoc.model_validate(gimac_profile).points if q.source.register_ != 30031
    ]
    d = ProfileDoc.model_validate(gimac_profile)
    pages = gimac_pages | {1: gimac_pages[1] + "\n" + line}
    args = {"profile_id": d.profile_id, "source_doc_hash": d.source_doc_hash, "device": d.device, "connection": d.connection}  # fmt: skip
    draft = generate_profile([*others, p], pages=pages, **args)
    assert (
        p.point_id in {i for b in plan_blocks(draft.profile.points) for i in b.point_ids}
    ) is read
    mine = {(i.code, i.level) for i in draft.issues if i.point_id == p.point_id}
    assert mine == ({("FORMAT", level)} if level else set())
    assert not [
        i for i in errors(draft.issues) if i.code != "REQUIRED"
    ]  # freq 빠져도 필수 4개는 그대로


def test_shortened_evidence_without_format_is_not_dropped_silently(gimac_profile, gimac_pages):
    """근거를 형식 암호 없이 줄이면 초안은 그 포인트를 읽지 않고, 규칙 검사가 쪽의 행으로 READ_BLOCK error."""
    d = ProfileDoc.model_validate(gimac_profile)
    freq = next(q for q in d.points if q.point_id == "freq")
    freq.evidence.text = "30031 30 4 주파수"
    args = {"profile_id": d.profile_id, "source_doc_hash": d.source_doc_hash, "device": d.device, "connection": d.connection}  # fmt: skip
    draft = generate_profile(d.points, pages=gimac_pages, **args)
    assert [(i.code, i.point_id) for i in errors(draft.issues)] == [("READ_BLOCK", "freq")]


class _Fixed:
    def __init__(self, body):
        self.body = json.dumps(body)

    def converse(self, **kw):
        return {"output": {"message": {"content": [{"text": self.body}]}}, "stopReason": "end_turn"}
