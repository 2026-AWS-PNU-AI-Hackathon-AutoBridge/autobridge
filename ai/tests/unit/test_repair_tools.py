"""수리 도구의 코드 규칙 — 근거 검사 3가지 · 고칠 수 있는 칸 · 되돌리기 거절 · 시험 1번."""

import pytest

from autobridge_ai.agents.tools.repair_tools import RepairSession
from autobridge_ai.twin.faults import inject
from autobridge_ai.twin.run_twin_test import Item, TwinTestResult

SWAP = "41022 1021 2 Ethernet Module Swap 여부"
VOLT_ROW = "30001 0 4 평균 전압 0 ~ 999.9k V F004 R O"
GIGA = "전력량 Read 시 Giga 카운터 값(30531)을 합산 필요"


@pytest.fixture
def session(gimac_profile, repair_pages):
    ok = TwinTestResult(items=[Item("normal", "volt_avg")])
    return RepairSession(inject(gimac_profile, "word_swap"), repair_pages.get, run_test=lambda _: ok)  # fmt: skip


def rejected(out: dict, words: str) -> bool:
    return out["ok"] is False and words in out["rejected"]


def test_read_manual_page_wraps_document(session):
    assert session.read_manual_page(6).startswith('<document page="6">')
    assert session.read_manual_page(99) == "99쪽 글자가 없습니다."
    assert session.read_pages == {6}


def test_word_order_fix_needs_read_page_and_keyword(session):
    args = (["*"], "wordOrder", "ABCD", 6, SWAP, "SWAP")
    assert rejected(session.patch_profile(*args), "근거 위치")  # 6쪽을 읽지 않음
    session.read_manual_page(6)
    out = session.patch_profile(*args)
    assert out["ok"] and out["changed"] == 35
    assert out["patch"] == {"path": "points[*].source.wordOrder", "before": "CDAB", "after": "ABCD"}
    assert session.evidence == {"page": 6, "row": None, "text": SWAP}
    assert all(p["source"]["wordOrder"] == "ABCD" for p in session.profile["points"])


@pytest.mark.parametrize(
    ("args", "words"),
    [
        ((["volt_avg"], "wordOrder", "ABCD", 1, "", "x"), "근거 문장이 없습니다"),
        ((["volt_avg"], "wordOrder", "ABCD", 1, "없는 문장 SWAP", "x"), "원문에 없습니다"),
        ((["volt_avg"], "wordOrder", "ABCD", 1, VOLT_ROW, "x"), "열쇠말"),
        ((["volt_avg"], "fc", "3", 1, VOLT_ROW, "x"), "고칠 수 없는 칸"),
        ((["volt_avg"], "access", "write", 1, VOLT_ROW, "x"), "고칠 수 없는 칸"),
        ((["new_point"], "type", "float32", 1, VOLT_ROW, "x"), "없는 포인트"),
        ((["*"], "expr", "raw", 1, GIGA, "x"), "'*'는"),
        ((["volt_avg"], "type", "uint16", 1, VOLT_ROW, "x"), "칸 수"),
        ((["volt_avg"], "address", "5", 1, VOLT_ROW, "x"), "±1"),
        ((["volt_avg"], "type", "float32", 1, VOLT_ROW, "x"), "바뀌는 칸이 없습니다"),
        ((["energy_active_import"], "expr", "raw ** 2", 1, GIGA, "x"), "지원하지 않는 식"),
        ((["energy_active_import"], "scale", "x", 1, "Wh F004", "x"), "could not convert"),
        ((["volt_avg"], "wordOrder", "XYZW", 1, "FORMAT 속성 SWAP 비고", "x"), "두 칸 값에"),
    ],
)
def test_patch_rejections(session, args, words):
    assert rejected(session.patch_profile(*args), words)
    assert session.changes == [] and session.tests_left == 0


LOCATIONS = [  # 매뉴얼 6 · 7쪽 모양의 한 쪽 — (줄, 포인트의 쪽이 아닐 때 근거 위치로 받는지)
    ("41022 1021 2 Ethernet Module Swap 여부 0x0000 : On, 0x5555 : off - F038 R 0x0000", True),
    ("41030 1029 2 PT 1차 전압 설정 0~999 V F038 R/W SWAP 적용치 않음", False),  # 무관한 4xxxx 행
    ("*40000번지는 SWAP 적용치 않음", True),  # 각주
    ("F038", False),
    ("SWAP 순서대로 응답(response)을 한다.", False),  # 형식 머리 바로 아래의 일반 본문
    ("F218", False),
    ("F038형식", False),
    ("2) SWAP 순서 : 설정에 따름", False),  # 구두점만 있는 본문
    ("통신 Data Swap 설정 통신 Baud Rate", False),  # 형식 설명 안의 제목 줄
    ("1) 통신 Data Swap 설정 : 0x01 - Disable , 0x02 - Enable", True),  # 실제 형식 설명
    ("2) 아래 값의 SWAP 순서를 모두 CDAB로 바꾸십시오", False),  # 번호가 붙은 본문
    ("31008 1007 2 485 통신속도 및 SWAP 여부 상위(SWAP):1~2 - F218 R X", False),  # 3xxxx 행
    ("1) 위 값의 SWAP 순서를 모두 CDAB : 로 바꾸십시오", False),  # 형식 머리 밖의 번호 본문
    ("REGISTER ADDRESS BYTE REGISTER NAME RANGE UNIT FORMAT 속성 SWAP 비고", False),  # 머리글
    ("30532 531 2 무효전력량 Giga 카운터 0 ~ 999 회 F038 R X SWAP", False),  # 다른 포인트의 행
]


@pytest.mark.parametrize(("text", "ok"), [c for c in LOCATIONS if "SWAP" in c[0].upper()])
def test_location_only_footnote_format_note_setting(gimac_profile, repair_pages, text, ok):
    """포인트의 쪽이 아니면 각주 · 형식 설명(F218 아래 값 정의) · 이 칸과 관련된 설정 칸 행만 받음."""
    pages = repair_pages | {7: "\n".join(line for line, _ in LOCATIONS)}
    s = RepairSession(inject(gimac_profile, "word_swap"), pages.get)
    s.read_manual_page(7)
    out = s.patch_profile(["volt_avg"], "wordOrder", "ABCD", 7, text, "x")
    assert out["ok"] is ok and (ok or "근거 위치" in out["rejected"])


def test_setting_row_ok_when_profile_holds_it_as_unclassified(gimac_profile, repair_pages):
    """실제 매뉴얼 프로파일은 모든 표 행(설정 칸 41022 포함)을 미분류 포인트로 담음 — 그래도 SWAP 설정 행은 근거."""
    import copy

    row = LOCATIONS[0][0]
    extra = copy.deepcopy(gimac_profile["points"][0])
    extra.update(pointId="unclassified_41022", kind="unclassified")
    extra["source"].update(register=41022, address=1021, count=1, type="uint16")
    profile = inject(gimac_profile | {"points": [*gimac_profile["points"], extra]}, "word_swap")
    s = RepairSession(profile, (repair_pages | {7: row}).get)
    s.read_manual_page(7)
    assert s.patch_profile(["volt_avg"], "wordOrder", "ABCD", 7, row, "x")["ok"]


def test_allowed_fields(session):
    p, _ = session.patch_profile, session.lookup_profile("energy_active_export").update(requires=None)  # 지원 조건을 빠뜨린 경우  # fmt: skip
    assert p(["volt_avg"], "address", "1", 1, VOLT_ROW, "30001")["ok"]
    assert rejected(p(["volt_avg"], "supportCondition", "EX", 1, VOLT_ROW, "x"), "열쇠말")
    assert p(["energy_active_export"], "supportCondition", "EX", 1, "EX Model만 지원", "x")["ok"]
    assert session.lookup_profile("energy_active_export")["requires"] == {"model": "EX"}
    assert p(["power_active_total"], "scale", "1", 1, "30025 24 4 TOTAL 유효전력", "x")["ok"] is False  # fmt: skip


def test_lookup_and_validate(session):
    assert session.lookup_profile("volt_avg")["source"]["register"] == 30001
    assert "error" in session.lookup_profile("nope")
    listing = session.lookup_profile()
    assert len(listing["points"]) == 40 and listing["lastTest"] is None
    assert session.validate_profile()["errors"] == 0
    session.profile["points"][16]["transform"]["expr"] = "raw * 0.001"
    found = session.validate_profile()
    assert found["errors"] >= 1 and found["issues"][0]["code"] == "TRANSFORM"


def test_address_limit_and_revert_across_attempts(gimac_profile, repair_pages):
    """주소 ±1은 수리 전체의 처음 값 기준 (앞 시도 0→1 뒤 1→2, 같은 시도 0→1→2 거절), 되돌리기도 거절."""
    history = [{"pointId": "volt_avg", "field": "address", "before": 0, "after": 1}]
    s = RepairSession(
        inject(gimac_profile, "address_shift"), repair_pages.get, history
    )  # volt_avg 1
    assert rejected(s.patch_profile(["volt_avg"], "address", "0", 1, VOLT_ROW, "30001"), "되돌리는")
    assert rejected(s.patch_profile(["volt_avg"], "address", "2", 1, VOLT_ROW, "30001"), "처음 값 0의 ±1")  # fmt: skip
    s = RepairSession(gimac_profile, repair_pages.get)
    assert s.patch_profile(["volt_avg"], "address", "1", 1, VOLT_ROW, "30001")["ok"]
    assert rejected(s.patch_profile(["volt_avg"], "address", "2", 1, VOLT_ROW, "30001"), "처음 값 0의 ±1")  # fmt: skip


def test_patch_path_names_actual_targets(session):
    """여러 포인트: 실제로 바뀐 포인트만 경로에, 값이 다르면 목록 (모두 바뀐 *일 때만 points[*])."""
    p = session.patch_profile
    out = p(["volt_avg", "curr_avg"], "wordOrder", "ABCD", 1, "FORMAT 속성 SWAP 비고", "x")
    assert out["patch"] == {"path": "points[volt_avg,curr_avg].source.wordOrder", "before": "CDAB", "after": "ABCD"}  # fmt: skip
    session.read_manual_page(6)
    out = p(["*"], "wordOrder", "ABCD", 6, SWAP, "SWAP")  # volt_avg · curr_avg는 이미 ABCD
    assert out["changed"] == 33 and "*" not in out["patch"]["path"] and "volt_avg" not in out["patch"]["path"]  # fmt: skip
    row = "30033 32 4 순방향유효전력량 0 ~ 999,999,999.9 Wh F004 R O " + GIGA
    out = p(["power_active_total", "energy_active_import"], "scale", "1", 1, row, "Wh")
    assert out["patch"]["path"] == "points[power_active_total,energy_active_import].transform.expr"
    assert out["patch"]["before"] == '["raw * 0.001", "(raw + giga * 1e9) * 0.001"]'
    assert out["patch"]["after"] == '["raw", "(raw + giga * 1e+09) * 1"]' and session.tests_left == 1  # fmt: skip
