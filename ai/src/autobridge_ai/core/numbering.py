"""문서 전체의 번호 체계 — 표 줄에 번호나 주소 한쪽만 있을 때 쓸 읽기 명령(fc) · 1부터 센 번호 규칙 (코드 100%).

표 줄만으로 번호 체계를 확인하지 못한 줄(`validate.number_system`이 사유를 돌려준 줄)은 원래 Point를 만들지
않습니다. 그런데 주소만 적는 매뉴얼(AcuRev · ABB: 0부터 센 주소 + "0x03 Read")과 번호만 적는
매뉴얼(Rootech: "Register 주소는 register에서 1을 빼서")은 문서의 다른 곳에 규칙을 적습니다. 그 글을 찾으면
근거(쪽 · 원문)와 함께 규칙을 돌려주고, 표준화는 그 줄을 확인 필요(review)로 받아 현장 확인 항목을 남깁니다.
읽기 명령이 둘 다(3 · 4) 비슷하게 나오면 정하지 않습니다(None).
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass

from autobridge_ai.core.validate import parse_number, register_to_address

HOLDING = re.compile(
    r"0x03(?![0-9a-f])|\b03h\b|\bfc\s*0?3\b|function\s*code\s*0?3\b|read\s+holding|holding\s+register",
    re.I,
)
INPUT = re.compile(
    r"0x04(?![0-9a-f])|\b04h\b|\bfc\s*0?4\b|function\s*code\s*0?4\b|read\s+input\s+reg|input\s+register",
    re.I,
)
# 번호가 1부터라는 문장 — 'register에서 1을 빼서' · 'address = register - 1' · 'register = address + 1' · '1-based'
ONE_BASED = re.compile(
    r"(?:register|레지스터)[^.\n]{0,40}?(?:1을\s*빼|minus\s*(?:1|one)\b|subtract\w*\s*(?:1|one)\b|less\s+one)|"
    r"\b(?:1|one)[\s-]*based\b|address\s*=\s*register\s*(?:number\s*)?[-–]\s*1\b|"
    r"register\s*(?:number\s*)?=\s*address\s*\+\s*1\b",
    re.I,
)
# 표의 번호 · 주소가 0부터라는 문장 ('0-based' · 'address is the data used in the Modbus frame' · 'PDU address')
ZERO_BASED = re.compile(
    r"\b(?:0|zero)[\s-]*based\b|\bpdu\s+address|address(?:es)?\s+(?:is|are)\s+the\s+(?:data|value)s?\s+"
    r"used\s+in\s+the\s+(?:modbus\s+)?frame|(?:주소|번호)[^.\n]{0,20}0부터",
    re.I,
)
BASE = {3: 40001, 4: 30001}  # 읽기 명령 → 매뉴얼 번호 첫 번호 (Modicon 5자리, 주소 9998까지)
FCS = {
    3: {3, 6, 16},
    4: {4},
}  # 그 영역의 fc (보관 레지스터는 쓰기 6 · 16도 — 속성 W 줄은 쓰기 fc로)
BASE6 = {3: 400001, 4: 300001}  # 주소가 9999 이상이면 6자리 Modicon 번호 (AcuRev 12800 → 412801)


def modicon(fc: int, address: int) -> int:
    """읽기 명령 · 주소 → 매뉴얼 번호 (validate.REGISTER_TABLES와 맞는 5 · 6자리)."""
    return BASE[fc] + address if address <= 9998 else BASE6[fc] + address


@dataclass(frozen=True)
class Numbering:
    fc: int  # 3 보관(holding) · 4 입력(input)
    one_based: bool  # 번호만 있는 줄: 주소 = 번호 − 1
    page: int  # 근거 쪽 (Excel은 시트 번호), 가정이면 0
    text: str  # 근거 원문 줄, 가정이면 ""
    assumed: bool = False  # 문서에 읽기 명령이 없어 가장 흔한 3번(보관)으로 가정
    # 1부터 센다는 말이 없어도 번호 열('Register')은 Modbus 관례대로 1부터 센 번호로 가정 (주소 열은 0부터)
    one_based_assumed: bool = False
    zero_based: bool = False  # 표의 주소가 0부터라는 문장이 있음 (주소 열만 있는 표를 문서로 확인)

    def documents(self, register_only: bool) -> bool:
        """번호 · 주소 한쪽만 있는 줄의 규칙을 문서 문장으로 모두 확인했는지 — 읽기 명령 문장이 있고, 번호 열이면
        1부터 센다는 문장, 주소 열이면 0부터라는 문장. 아니면 가정이 섞여 확인 필요."""
        return not self.assumed and (self.one_based if register_only else self.zero_based)

    def site_check(self) -> str:
        rule = " · 번호만 있는 줄은 주소 = 번호 − 1" if self.one_based else ""
        if self.one_based_assumed and not self.one_based:
            rule = "(번호만 있는 줄은 Modbus 관례대로 1부터 센 번호로 보고 주소 = 번호 − 1로 가정)"
        if self.assumed:
            return (
                f"번호 체계 — 표에 번호 · 주소가 함께 없고 매뉴얼에 읽기 명령도 없어 3번(보관 레지스터){rule}으로 "
                "가정함. 실제 장비 응답으로 반드시 확인"
            )
        return (
            f"번호 체계 — 표에 번호 · 주소가 함께 없어 매뉴얼 {self.page}쪽 「{self.text[:80]}」에서 "
            f"읽기 명령 {self.fc}번{rule}으로 정함. 실제 장비 응답으로 확인"
        )

    def resolve(
        self, register: str | None, address: str | None
    ) -> tuple[int, int, set[int]] | None:
        """번호 · 주소 한쪽만 있는 줄 → (매뉴얼 번호, 주소, {fc}). 이 규칙으로도 못 정하면 None."""
        reg, addr = parse_number(register), parse_number(address)
        if reg is None and addr is not None:  # 주소만: 0부터 센 통신 주소
            return modicon(self.fc, addr), addr, FCS[self.fc]
        if reg is not None and addr is None:
            if (table := register_to_address(reg)) is not None and self.fc in table[1]:
                return reg, table[0], table[1]  # 30001 · 40001처럼 범위가 fc와 맞는 번호
            if (self.one_based or self.one_based_assumed) and reg >= 1:
                return modicon(self.fc, reg - 1), reg - 1, FCS[self.fc]
        return None


def _first(pages: Mapping[int, str], pattern: re.Pattern[str]) -> tuple[int, str] | None:
    for n in sorted(pages):
        for line in pages[n].splitlines():
            if pattern.search(line):
                return n, line.strip()
    return None


def document_numbering(pages: Mapping[int, str]) -> Numbering:
    """쪽(시트) 글자에서 읽기 명령 · 1부터 센 번호 규칙. 읽기 명령이 한쪽으로 분명하지 않으면 3번(보관)
    가정(assumed=True) — 줄만으로 번호 체계를 확인한 표에는 쓰이지 않고, 쓰이면 모두 확인 필요가 됩니다."""
    text = "\n".join(pages.values())
    holding, inputs = len(HOLDING.findall(text)), len(INPUT.findall(text))
    one = _first(pages, ONE_BASED)
    zero = ZERO_BASED.search(text) is not None
    if holding >= max(1, 2 * inputs):
        fc, pattern = 3, HOLDING
    elif inputs >= max(1, 2 * holding):
        fc, pattern = 4, INPUT
    else:
        return Numbering(
            3,
            one is not None,
            *(one or (0, "")),
            assumed=True,
            one_based_assumed=one is None,
            zero_based=zero,
        )
    page, line = _first(pages, pattern) or (0, "")
    if one is not None:  # 1부터 센 번호 규칙이 있으면 그 줄을 근거로
        page, line = one
    return Numbering(
        fc, one is not None, page, line, one_based_assumed=one is None, zero_based=zero
    )
