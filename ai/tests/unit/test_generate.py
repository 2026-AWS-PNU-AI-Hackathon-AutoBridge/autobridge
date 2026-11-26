from datetime import UTC, datetime
from typing import Any

import pytest

from autobridge_ai.contracts.internal_models import Defaults
from autobridge_ai.contracts.message_models import ProfileDoc
from autobridge_ai.core.dictionary import get_dictionary
from autobridge_ai.core.generate import (
    MODEL_CHECK,
    SWAP_CHECK,
    generate_profile,
    plan_blocks,
    read_blocks,
    swap_points,
)
from autobridge_ai.core.parse_pdf import TableRow
from autobridge_ai.core.standardize import UNMAPPED, to_point
from autobridge_ai.core.validate import errors


def doc_args(gimac_profile: dict) -> dict[str, Any]:
    d = ProfileDoc.model_validate(gimac_profile)
    return {
        "profile_id": d.profile_id,
        "source_doc_hash": d.source_doc_hash,
        "device": d.device,
        "connection": d.connection,
        "site_checks": d.site_checks,
        "created_by": d.created_by,
        "created_at": d.created_at,
    }


def test_gimac_blocks_split_by_model_and_gap(gimac_profile):
    points = ProfileDoc.model_validate(gimac_profile).points
    # EX 전용(requires.model=EX: 30045~30065 · 30534)은 따로, 끊긴 곳(526~529)에서 나눔
    assert read_blocks(points) == [[0, 44], [44, 22], [521, 5], [530, 3], [533, 1]]
    model = {b.start: (b.fc, b.model) for b in plan_blocks(points)}
    assert model == {0: (4, None), 44: (4, "EX"), 521: (4, None), 530: (4, None), 533: (4, "EX")}
    assert read_blocks(points, max_read=10)[:2] == [[0, 10], [10, 10]]
    assert read_blocks(points, max_read=80) == [[0, 44], [44, 22], [521, 5], [530, 3], [533, 1]]


def test_same_address_split_by_fc(gimac_profile):
    """입력(fc 4) · 유지(fc 3) 레지스터가 같은 주소여도 묶음은 fc마다 따로 (게이트웨이는 포인트의 fc로 읽음)."""
    volt = ProfileDoc.model_validate(gimac_profile).points[0]
    held = volt.model_copy(update={"point_id": "unclassified_40001", "source": volt.source.model_copy(update={"fc": 3})})  # fmt: skip
    assert [(b.fc, b.start, b.count) for b in plan_blocks([volt, held])] == [(3, 0, 2), (4, 0, 2)]


@pytest.mark.parametrize("bad", [0, -1, 125, 200])
def test_max_read_only_1_to_124(gimac_profile, bad):
    points = ProfileDoc.model_validate(gimac_profile).points
    with pytest.raises(ValueError, match="max_read는 1~124"):
        read_blocks(points, max_read=bad)
    assert read_blocks(points[:1], max_read=124) == [[0, 2]]


def test_write_only_left_out(gimac_profile):
    points = ProfileDoc.model_validate(gimac_profile).points
    reset = points[0].model_copy(update={"point_id": "unclassified_1", "access": "write"})
    assert read_blocks([reset]) == []
    with pytest.raises(ValueError, match="max_read"):
        read_blocks(points[:1], max_read=1)


WH_RESET = TableRow(page=1, row=1, register="1", address="0", byte="2", name="Wh RESET", range="-", unit="-", format="F001", access="W", swap="-")  # fmt: skip


def test_draft_keeps_write_point_out_of_read_blocks(gimac_profile, gimac_pages):
    points = ProfileDoc.model_validate(gimac_profile).points
    reset = to_point(WH_RESET, get_dictionary(), UNMAPPED, "recommended", False, None, instance=41)
    pages = gimac_pages | {1: gimac_pages[1] + "\n" + reset.evidence.text}
    draft = generate_profile([*points, reset], pages=pages, **doc_args(gimac_profile))
    blocks = [[0, 44], [44, 22], [521, 5], [530, 3], [533, 1]]
    got = draft.profile.model_dump(by_alias=True, mode="json")
    assert got == gimac_profile | {"readBlocks": blocks, "points": [*gimac_profile["points"], got["points"][-1]]}  # fmt: skip
    assert (draft.profile.points[-1].access, draft.profile.points[-1].source.fc) == ("write", 5)
    assert read_blocks(draft.profile.points) == blocks  # 쓰기 명령(fc 5 · 주소 0)은 묶음에 없음
    assert draft.issues == []


def test_draft_reports_rule_issues_and_fills_rtu_defaults(gimac_profile, gimac_pages):
    args = doc_args(gimac_profile)
    args["connection"] = args["connection"].model_copy(update={"transport": "modbus_rtu"})
    defaults = Defaults.model_validate({"baud": 38400, "parity": "none", "slaveId": 1, "evidence": {"page": 7, "row": 1, "text": "x"}})  # fmt: skip
    points = ProfileDoc.model_validate(gimac_profile).points[1:]  # volt_avg 빠짐
    args["created_at"] = None  # 없으면 지금 시각
    draft = generate_profile(points, pages=gimac_pages, defaults=defaults, **args)
    assert (draft.profile.connection.baud, draft.profile.connection.parity) == (38400, "none")
    assert draft.profile.created_at.tzinfo is not None
    assert draft.profile.created_at <= datetime.now(UTC)
    assert errors(draft.issues) == [] and "REQUIRED" in [i.code for i in draft.issues]


def test_swap_points_become_site_check(gimac_profile, gimac_pages):
    """SWAP O인 2칸 포인트가 있으면 연결별 순서 설정 확인을 siteChecks에 (SWAP X · 1칸은 대상 아님)."""
    d = ProfileDoc.model_validate(gimac_profile)
    args: dict[str, Any] = doc_args(gimac_profile) | {"site_checks": ["CT·PT 비율 반영 여부"]}
    draft = generate_profile(d.points, pages=gimac_pages, **args)
    swapped = swap_points(d.points)
    assert "volt_avg" in swapped and "unclassified_30526" not in swapped  # F038 1칸 · SWAP X
    assert len(swapped) == 35  # 2칸 · SWAP O (30001~30065 33개 + DI 카운터 2개)
    checks = draft.profile.site_checks
    assert checks[0] == "CT·PT 비율 반영 여부" and checks[1].startswith(SWAP_CHECK + "35개 포인트")
    assert draft.issues == []
    no_swap = [p for p in d.points if p.source.count == 1]  # 1칸만 (SWAP X)
    assert swap_points(no_swap) == []
    only = generate_profile(no_swap, pages=gimac_pages, **args).profile.site_checks
    # SWAP 항목은 없고, 1칸 EX 전용 칸(30534)의 지원 조건은 장비 한 번 확인 항목으로
    assert only[0] == "CT·PT 비율 반영 여부" and len(only) == 2
    assert only[1].startswith(MODEL_CHECK.format(model="EX") + "1개 포인트")
    # 호출하는 쪽이 이미 SWAP 확인 항목을 줬으면 두 번 넣지 않음
    assert generate_profile(d.points, pages=gimac_pages, **doc_args(gimac_profile)).profile.site_checks == d.site_checks  # fmt: skip
