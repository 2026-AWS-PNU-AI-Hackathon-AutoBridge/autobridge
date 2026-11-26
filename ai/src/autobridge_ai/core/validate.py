"""규칙 검사 validate_profile — 코드 100% (docs/ai/features/reading.md 6-2).

ProfileDoc(계약 생성 모델)을 받아 위반 목록을 돌려줍니다. 고치지 않고 알리기만 합니다.
- error: 이대로 내보내면 틀린 값을 읽음 → 수리 · 사람 확인
- review: 매뉴얼만으로 정할 수 없음 → "확인 필요" (고르지 않음)
"""

from __future__ import annotations

import ast
import math
import re
from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from functools import lru_cache
from typing import TYPE_CHECKING, Literal

from autobridge_ai.contracts.message_models import Point, ProfileDoc
from autobridge_ai.core.dictionary import Dictionary, get_dictionary
from autobridge_ai.core.notation import close_type, type_tokens

if TYPE_CHECKING:
    from autobridge_ai.core.parse_pdf import TableRow

MAX_READ = 124  # 한 묶음 최대 칸 수 (GIMAC1000 16쪽 "MAX register read count")

TYPE_COUNT = {
    "uint16": 1,
    "int16": 1,
    "uint32": 2,
    "int32": 2,
    "float32": 2,
    "float64": 4,
    "uint64": 4,
    "int64": 4,
}
# 매뉴얼 형식 암호 → 허용 자료형. F038 = 1칸 16bit 정수 → int16
# F217~F225는 GIMAC 7~8쪽 "Format 상세"에 "F038형식"(비트 · 상하위 바이트 설정값)으로 적힘 → int16
FORMAT_TYPES = {"F004": {"float32"}, "F037": {"uint32"}, "F038": {"int16"}}
FORMAT_TYPES |= {f"F{n}": {"int16"} for n in range(217, 226)}
FORMAT_TYPES |= {
    t.upper(): {t} for t in TYPE_COUNT
}  # 자료형 이름을 쓴 표(Excel 등): FLOAT32 → float32
# 이 표에 없는 형식(F040 MAC · F041 IP · STRING 등)은 계약 자료형으로 나타낼 수 없어 읽지 않음
ENUMS = {
    "kind": {"requested", "recommended", "unclassified"},
    "confidence": {"high", "review"},
    "wordOrder": {"ABCD", "CDAB", "BADC", "DCBA"},
    "objectType": {"analog-input", "analog-value", "binary-input", "multi-state-input"},
}
WRITE_FC = {5, 6, 15, 16}
# Giga 카운터 1 = 10⁹ — 매뉴얼에 없고 범위에서 추정한 가정 (현장 확인 항목)
GIGA_MULTIPLIER = 1e9
GIGA_INPUT_TYPE = "uint16"  # 비고의 Giga 카운터 입력(30531~30535 = fc 4 · 주소 530~534)
# 매뉴얼 번호 범위 → (첫 번호, 허용 fc). 통신 주소 = 번호 − 첫 번호 (30001 = 0)
REGISTER_TABLES = [
    (range(1, 10000), 1, {1, 5, 15}),
    (range(10001, 20000), 10001, {2}),
    (range(30001, 40000), 30001, {4}),
    (range(40001, 50000), 40001, {3, 6, 16}),
    # 6자리 Modicon 번호 (Carlo Gavazzi EM24: 300001 = 입력 0 · 400001 = 보관 0)
    (range(100001, 165537), 100001, {2}),
    (range(300001, 365537), 300001, {4}),
    (range(400001, 465537), 400001, {3, 6, 16}),
]
_FC_SPACE = {
    1: "coil",
    5: "coil",
    15: "coil",
    2: "discrete",
    4: "input",
    3: "holding",
    6: "holding",
    16: "holding",
}
_ROW = re.compile(r"^\s*(\d+)\s+(\d+)\s+(\d+)\s")  # REGISTER ADDRESS BYTE
_CODE = r"F\d{3}(?!\d)|STRING|(?i:u?int(?:16|32)|float(?:32|64))(?![A-Za-z0-9])"  # 형식 암호 · 자료형 이름
_FORMAT = re.compile(rf"(\S+)\s+({_CODE})\s+(R/W|RW|RO|WO|R|W)(?:\s|$)")  # UNIT FORMAT 속성
_FORMAT_CODE = re.compile(rf"(?<![A-Za-z0-9])(?:{_CODE})(?![A-Za-z0-9])")  # 근거를 줄여도 찾음
_GIGA = re.compile(r"Giga\s*카운터\s*값\s*\((\d+)\)")  # 비고의 Giga 카운터 번호

Level = Literal["error", "review"]


@dataclass(frozen=True)
class Issue:
    code: str  # OVERLAP · COUNT · FORMAT · REGISTER_ADDRESS · EVIDENCE · CONTRADICTION · ...
    level: Level
    message: str
    point_id: str | None = None


@dataclass(frozen=True)
class ManualFact:
    """매뉴얼 한 곳에 적힌 설정값 (예: key="baud:설정값2", value="19600", page=7)."""

    key: str
    value: str
    page: int
    text: str


def _collapse_spaces(s: str) -> str:
    return " ".join(s.split())


def evidence_in_page(text: str, page_text: str) -> bool:
    """근거 원문이 쪽 글자에 그대로 있는지. "…"로 줄인 부분은 앞뒤 조각이 순서대로 있으면 됨."""
    page, pos = _collapse_spaces(page_text), 0
    for part in (p for p in (_collapse_spaces(x) for x in text.split("…")) if p):
        pos = page.find(part, pos)
        if pos < 0:
            return False
        pos += len(part)
    return bool(_collapse_spaces(text.replace("…", "")))


def register_to_address(register: int) -> tuple[int, set[int]] | None:
    """매뉴얼 번호 → (통신 주소, 허용 fc). 범위 밖이면 None."""
    for rng, base, fcs in REGISTER_TABLES:
        if register in rng:
            return register - base, fcs
    return None


ACCESS = {
    "R": "R",
    "RO": "R",
    "R/W": "R/W",
    "RW": "R/W",
    "W": "W",
    "WO": "W",
}  # 속성 표기 → R · R/W · W
_NUMBER = re.compile(r"\d+|0[xX][0-9A-Fa-f]+")
_HEX_H = re.compile(r"[0-9][0-9A-Fa-f]*[hH]|[0-9A-Fa-f]{4}[hH]")  # 0000h · 000Ah · 2000H


_GIMAC_CODE = re.compile(r"(?<![A-Za-z0-9])(?:F\d{3}(?!\d)|STRING)(?![A-Za-z0-9])")


def evidence_types(text: str) -> set[str]:
    """근거 원문에서 알아본 자료형 (형식 암호 F004 · 자료형 이름 INT32 · 'Unsigned Long')."""
    codes = {c.upper() for c in _GIMAC_CODE.findall(text)}
    found = {t for c in codes for t in FORMAT_TYPES.get(c, ())} | type_tokens(text)
    if not found:  # 한 글자 오타('Foat32') — 표준화와 같은 고침
        found = {t for w in text.split() if (t := close_type(w))}
    return found


def table_row(text: str) -> re.Match[str] | None:
    """GIMAC 꼴 표 행('번호 주소 BYTE …', 번호 = Modicon 번호 · 주소 = 번호 − 첫 번호)이면 그 맞춤.
    '5000 20480 4 …'(16진 · 10진 주소 두 열)처럼 숫자 셋으로 시작해도 Modicon 관계가 아니면 아님."""
    m = _ROW.match(text)
    if m is None or (t := register_to_address(int(m.group(1)))) is None or t[0] != int(m.group(2)):
        return None
    return m


def readable_format(text: str, type_: str | None = None, count: int | None = None) -> bool:
    """형식을 읽을 수 있는 행인지. 표준화 · 초안 · 검사가 모두 이 판정을 씁니다.

    GIMAC 꼴 행(번호 주소 BYTE …)은 '단위 형식 속성' 자리의 암호가 FORMAT_TYPES에 있고 행에 다른 암호가 없을 때만.
    그 밖의 행은 알아본 자료형이 하나뿐이고(F040 · STRING 같은 모르는 암호가 없고) type_이 그 자료형이며
    칸 수(count)가 그 자료형의 칸 수일 때."""
    if table_row(text) or (_ROW.match(text) and _FORMAT.search(text)):
        fmt, codes = _FORMAT.search(text), {c.upper() for c in _FORMAT_CODE.findall(text)}
        return fmt is not None and codes == {fmt.group(2).upper()} and codes <= FORMAT_TYPES.keys()
    if {c.upper() for c in _GIMAC_CODE.findall(text)} - FORMAT_TYPES.keys():
        return False
    found = evidence_types(text)
    if count is not None and type_ in TYPE_COUNT and TYPE_COUNT[type_] != count:
        return False
    return len(found) == 1 and found <= TYPE_COUNT.keys() and (type_ is None or type_ in found)


@lru_cache(maxsize=64)
def _squashed(page_text: str) -> str:
    return re.sub(r"\s+", "", page_text).casefold()


@lru_cache(maxsize=64)
def _page_lines(page_text: str) -> tuple[str, ...]:
    return tuple(ln for ln in page_text.splitlines() if ln.strip())


def evidence_tokens(text: str, page_text: str) -> tuple[bool, bool]:
    """근거 원문의 낱말이 쪽 글자에 있는지 — (첫 낱말(번호)이 있음, 낱말이 모두 있음). 칸이 줄바꿈 · 병합으로
    흩어진 표(세로 병합 비고가 줄 사이에 찍힘)와 단어 사이 공백이 사라진 글도 보도록 공백을 뺀 글에서 찾습니다."""
    page = _squashed(page_text)
    words = [w.casefold() for w in text.replace("…", " ").split()]
    missing = [w for w in words if w not in page]
    return bool(words) and words[0] not in missing, not missing


def parse_number(text: str | None) -> int | None:
    """번호 · 주소 칸의 10진 · 0x 16진 글자 → 수 (그 밖은 None). 원문은 근거에 그대로 남깁니다."""
    t = (text or "").strip()
    if _HEX_H.fullmatch(t):  # 16진 뒤 h 표기 (0000h · 2000H)
        return int(t[:-1], 16)
    if not _NUMBER.fullmatch(t):
        return None
    return int(t, 16) if t[:2].lower() == "0x" else int(t)


def number_system(register: str | None, address: str | None) -> tuple[int, int, set[int]] | str:
    """매뉴얼 번호 · 통신 주소 칸 → (번호, 주소, 읽기 fc 후보). 번호 체계를 확인하지 못하면 그 사유.

    번호 칸과 주소 칸이 모두 있고 주소 = 번호 − 첫 번호(REGISTER_TABLES)일 때만 확인된 것으로 봅니다.
    번호만 있으면(예: 3000 — 코일인지 1부터 센 레지스터인지 모름) · 주소만 있으면(읽기 명령을 모름) 확인 못 함.
    """
    reg, addr = parse_number(register), parse_number(address)
    if reg is None:
        if addr is None:
            return "번호 · 주소 칸이 없습니다"
        return f"주소 {address}만 있고 매뉴얼 번호가 없어 읽기 명령(fc)을 정하지 못했습니다"
    if (table := register_to_address(reg)) is None:
        return f"번호 {register}의 범위를 몰라 읽기 명령(fc)을 정하지 못했습니다"
    if addr is None:
        return f"번호 {register}만 있고 주소 칸이 없어 번호 체계(주소 = 번호 − {reg - table[0]})를 확인하지 못했습니다"
    if addr != table[0]:
        return f"번호 {register} → 주소 {table[0]}인데 표의 주소는 {address}입니다"
    return reg, addr, table[1]


def cells_text(row: TableRow) -> str:
    """표 줄의 셀 원문을 칸 순서대로 공백으로 이은 글 (Excel 근거 원문)."""
    names = (
        "register_",
        "address",
        "byte",
        "words",
        "name",
        "range",
        "unit",
        "scale",
        "format",
        "access",
        "swap",
        "note",
    )
    return " ".join(v for f in names if (v := (getattr(row, f) or "").strip()))


def cells_row(row: TableRow) -> str | None:
    """Excel 표 줄(파서가 정한 열 의미대로 옮긴 셀) → 검사용 표 행 '번호 주소 BYTE 이름 범위 단위 형식 속성 SWAP 비고'.

    번호 · 주소는 10진으로, 속성은 R · R/W · W로 맞춥니다. BYTE 열이 없으면 형식의 칸 수 × 2.
    번호 체계를 확인하지 못하면 None."""
    if isinstance(ns := number_system(row.register_, row.address), str):
        return None
    types = FORMAT_TYPES.get((row.format or "").strip().upper(), set())
    nbyte = parse_number(row.byte)
    nbyte = nbyte if nbyte is not None else 2 * TYPE_COUNT[min(types)] if len(types) == 1 else 0
    access = ACCESS.get((row.access or "").strip().upper(), row.access)
    cells = [row.name, row.range, row.unit, row.format, access, row.swap, row.note]
    return " ".join(
        [str(ns[0]), str(ns[1]), str(nbyte), *((c or "").strip() or "-" for c in cells)]
    )


def _tokens(text: str) -> list[str]:
    return text.replace("…", " ").split()


def _row_group(text: str, lines: list[str], i: int) -> str | None:
    """i번째 줄(번호로 시작)부터 이어진 행 묶음에 근거가 있으면 그 행(첫 줄 + 쓴 이어진 줄).

    쪽 글자에서 칸이 줄바꿈되면 범위 · 비고가 번호 없는 다음 줄로 넘어가고(근거에서는 칸 순서 자리),
    여러 줄에 걸친 비고 칸은 다음 번호 줄 뒤쪽에 찍히며, 코드 추출이 버린 칸(초기값)은 근거에 없습니다.
    그래서 이어진 줄은 근거에서 통째로 찾아 빼고, 남은 낱말은 앞부분이 첫 줄에 순서대로 있고 나머지가
    다음 번호 줄의 끝과 같으면 됨 (형식 암호까지는 첫 줄에서 — 이웃 줄을 근거로 빌려 쓰지 못하게).
    """
    conts, j = [], i + 1
    while j < len(lines) and not _ROW.match(lines[j]):
        conts.append(lines[j])
        j += 1
    rest, used = _collapse_spaces(text), []
    for c in (_collapse_spaces(c) for c in conts):
        if c and c in rest:
            rest, used = rest.replace(c, " ", 1), [*used, c]
    first, nxt, want = _tokens(lines[i]), _tokens(lines[j]) if j < len(lines) else [], _tokens(rest)
    if want[:3] != first[:3]:
        return None
    for k in range(
        len(want), 2, -1
    ):  # 앞 k낱말은 첫 줄에서, 나머지는 다음 번호 줄의 끝(비고 칸)에서
        head, tail = want[:k], want[k:]
        hay = iter(first)
        if not all(t in hay for t in head):
            continue
        if not tail or (
            _FORMAT_CODE.search(" ".join(head)) and tail == nxt[len(nxt) - len(tail) :]
        ):
            return " ".join([lines[i], *used])
    return None


def evidence_row(text: str, page_text: str, register: int) -> str | None:
    """근거가 들어 있는 쪽의 한 줄 (같은 번호로 시작하는 줄 먼저). 줄인 근거도 표 행 전체로 검사.

    한 줄에 없으면 같은 번호로 시작하는 행 묶음(줄바꿈된 칸)에서 찾습니다 (`_row_group`)."""
    all_lines = _page_lines(page_text)
    # 근거의 첫 낱말이 없는 줄은 볼 필요가 없음 (시트 글자 수천 줄 × 포인트 수천 개)
    first = next(iter(_tokens(text)), "")
    lines = [ln for ln in all_lines if first in ln and evidence_in_page(text, ln)]
    same = [ln for ln in lines if (m := _ROW.match(ln)) and int(m.group(1)) == register]
    if found := (same or lines or [None])[0]:
        return found
    starts = [
        i for i, ln in enumerate(all_lines) if (m := _ROW.match(ln)) and int(m.group(1)) == register
    ]
    return next(filter(None, (_row_group(text, list(all_lines), i) for i in starts)), None)


Linear = tuple[float, float, float]  # (raw 계수, giga 계수, 상수)


def _linear(node: ast.expr) -> Linear:
    """AST를 연산별로 계수로 바꿈. 곱은 한쪽이 상수일 때만 (변수 항끼리의 곱은 거부)."""
    match node:
        case ast.Constant(value=int() | float() as v) if type(v) is not bool:
            return 0.0, 0.0, float(v)
        case ast.Name(id="raw"):
            return 1.0, 0.0, 0.0
        case ast.Name(id="giga"):
            return 0.0, 1.0, 0.0
        case ast.BinOp(left=a, op=ast.Add(), right=b):
            x, y = _linear(a), _linear(b)
            return x[0] + y[0], x[1] + y[1], x[2] + y[2]
        case ast.BinOp(left=a, op=ast.Mult(), right=b):
            x, y = _linear(a), _linear(b)
            if x[:2] == (0.0, 0.0):
                x, y = y, x
            if y[:2] != (0.0, 0.0):
                raise ValueError("변수 항끼리의 곱")
            return x[0] * y[2], x[1] * y[2], x[2] * y[2]
    raise ValueError(ast.dump(node))


def linear_terms(expr: str) -> tuple[float, float] | None:
    """식 → (raw 계수, giga 계수). 수 · raw · giga · + · *만 쓴 a·raw + b·giga 꼴이 아니면 None."""
    try:
        raw_k, giga_k, const = _linear(ast.parse(expr, mode="eval").body)
    except (SyntaxError, ValueError):
        return None
    return (raw_k, giga_k) if const == 0 else None


def _table_row_checks(p: Point, row: str, d: Dictionary):
    """GIMAC 꼴 표 행(번호 주소 BYTE … 단위 형식 속성)과 칸마다 대조. 돌려줌(yield from 값): 단위 변환 계수."""
    s, pid = p.source, p.point_id
    unread = not readable_format(row)
    # 형식을 읽을 수 없는 행(STRING · F040 · 형식 없음)의 미분류 포인트만 review(읽지 않음 · 사람이 확인).
    # 형식표에 있는 형식의 자료형 · 칸 수 · BYTE 불일치는 미분류여도 error (틀린 자료형으로 읽게 됨)
    soft: Level = "review" if p.kind == "unclassified" and unread else "error"
    if s.type not in TYPE_COUNT:
        yield Issue("FORMAT", soft, f"자료형 {s.type!r}를 모릅니다", pid)
    elif s.count != TYPE_COUNT[s.type] and not unread:
        yield Issue("COUNT", soft, f"{s.type}는 {TYPE_COUNT[s.type]}칸인데 count={s.count}", pid)
    m = _ROW.match(row)
    if m is None:  # 부르는 쪽이 GIMAC 꼴 행만 넘긴다
        return
    reg, addr, nbyte = map(int, m.groups())
    if (reg, addr) != (s.register_, s.address):
        yield Issue(
            "REGISTER_ADDRESS", "error", f"근거는 {reg}/{addr}인데 {s.register_}/{s.address}", pid
        )
    if nbyte != s.count * 2:
        yield Issue("COUNT", soft, f"근거 BYTE={nbyte}인데 count={s.count}", pid)
    # 형식 암호 ↔ 자료형 — 행에서 단위 · 암호 · 속성을 하나로 확인하지 못하면 통과 아님
    fmt, codes = _FORMAT.search(row), {c.upper() for c in _FORMAT_CODE.findall(row)}
    if fmt is None or len(codes) != 1:
        msg = f"근거 행에서 단위 · 형식 암호 · 속성을 하나로 확인하지 못했습니다: {sorted(codes)}"
        yield Issue("FORMAT", soft, msg, pid)
    elif p.access == "write":
        pass  # 쓰기 명령은 읽어서 해석하지 않음 (F001 등 명령 형식) — 아래 WRITE_ONLY만
    elif (
        code := fmt.group(2).upper()
    ) not in FORMAT_TYPES:  # 계약 자료형으로 못 나타냄 → 읽기 묶음 밖
        yield Issue(
            "FORMAT", soft, f"형식 {code}는 계약 자료형으로 나타낼 수 없어 읽지 않습니다", pid
        )
    elif s.type not in FORMAT_TYPES[code]:
        yield Issue("FORMAT", soft, f"{code}는 {sorted(FORMAT_TYPES[code])}인데 {s.type}", pid)
    # 쓰기 전용 — 쓰기 명령은 access=write로 목록에만 남고(기본 차단) 읽지 않음
    row_w, write_fc = bool(fmt and ACCESS[fmt.group(3)] == "W"), s.fc in WRITE_FC
    if p.access == "write" and not (row_w and write_fc):
        msg = "access=write는 매뉴얼에 W로 적힌 쓰기 명령(fc 5 · 6 · 15 · 16)만"
        yield Issue("WRITE_ONLY", "error", msg, pid)
    elif p.access != "write" and (row_w or write_fc or p.access != "read"):
        yield Issue("WRITE_ONLY", "error", "쓰기 전용 포인트를 읽기 포인트로 두었습니다", pid)
    conv = d.conversions.get(d.canonical_unit(fmt.group(1))) if fmt else None  # Watt → W
    return conv.factor if conv and p.unit == conv.to else 1.0


def _generic_checks(p: Point, row: str):
    """GIMAC 꼴이 아닌 표 행 — 근거에서 알아본 자료형 · 칸 수 · 쓰기 명령만 대조 (칸 자리를 모름)."""
    s, pid = p.source, p.point_id
    found = evidence_types(row)
    unread = not readable_format(row, s.type, s.count)
    soft: Level = "review" if p.kind == "unclassified" and unread else "error"
    if s.type not in TYPE_COUNT:
        yield Issue("FORMAT", soft, f"자료형 {s.type!r}를 모릅니다", pid)
    elif s.count != TYPE_COUNT[s.type] and not unread:
        yield Issue("COUNT", soft, f"{s.type}는 {TYPE_COUNT[s.type]}칸인데 count={s.count}", pid)
    if p.access == "write":
        pass
    elif len(found) == 1 and s.type not in found:
        yield Issue("FORMAT", soft, f"근거의 자료형은 {sorted(found)}인데 {s.type}", pid)
    elif (
        len(found) != 1
    ):  # 자료형 이름이 없으면 확인 필요, 둘 이상이면 어느 것인지 모름 (표준 포인트면 error)
        msg = f"근거에서 자료형을 하나로 확인하지 못했습니다: {sorted(found)}"
        level: Level = "review" if p.kind == "unclassified" or not found else "error"
        yield Issue("FORMAT", level, msg, pid)
    if p.access == "write" and s.fc not in WRITE_FC:
        yield Issue(
            "WRITE_ONLY", "error", "access=write인데 쓰기 fc(5 · 6 · 15 · 16)가 아닙니다", pid
        )
    elif p.access != "write" and (s.fc in WRITE_FC or p.access != "read"):
        yield Issue("WRITE_ONLY", "error", "쓰기 전용 포인트를 읽기 포인트로 두었습니다", pid)


def _cell_factor(cell: TableRow, p: Point, d: Dictionary) -> float | None:
    """Excel 표 줄의 단위 · 배율 칸으로 다시 계산한 raw 계수 (화면 단위가 사전 단위일 때만)."""
    from autobridge_ai.core.standardize import display_unit, row_scale, row_unit

    unit, factor = display_unit(row_unit(cell, d), d)
    if unit is None or unit != p.unit:
        return None
    scale = row_scale(cell)
    return factor * (scale.factor if scale else 1.0)


def _check_point(
    p: Point, d: Dictionary, pages: Mapping[int, str] | None, cell: TableRow | None = None
) -> Iterable[Issue]:
    s, pid, ev = p.source, p.point_id, p.evidence.text

    def issue(code: str, msg: str, level: Level = "error") -> Issue:
        return Issue(code, level, msg, pid)

    # 형식 — 정해진 보기 안의 값인지
    values = {"kind": p.kind, "confidence": p.confidence, "wordOrder": s.word_order}
    values["objectType"] = p.bacnet.object_type
    for name, value in values.items():
        if value not in ENUMS[name]:
            yield issue("FORMAT", f"{name}={value!r}는 허용값이 아닙니다")
    # 번호 ↔ 주소
    table = register_to_address(s.register_)
    if table is None:
        yield issue("REGISTER_ADDRESS", f"번호 {s.register_}의 범위를 모릅니다")
    else:
        address, fcs = table
        if s.address != address:
            yield issue("REGISTER_ADDRESS", f"번호 {s.register_} → 주소 {address}인데 {s.address}")
        if s.fc not in fcs:
            yield issue("REGISTER_ADDRESS", f"번호 {s.register_}는 fc {sorted(fcs)}인데 {s.fc}")
    # 근거 원문 존재 — 근거가 든 쪽의 한 줄(표 행)로 아래 검사를 함 (pages가 없으면 한 번 error)
    row, page, factor = ev, p.evidence.page, None
    if cell is not None:  # Excel — 파서가 정한 열 의미와 셀 값으로 검사
        if not evidence_in_page(ev, cells_text(cell)):
            yield issue("EVIDENCE", f"근거 원문이 표 {page}시트 {p.evidence.row}줄의 셀에 없습니다")
        row = cells_row(cell) or ev
        factor = _cell_factor(cell, p, d)
    elif pages is None:
        pass
    elif page not in pages:
        yield issue("EVIDENCE", f"{page}쪽 글자가 없어 근거를 확인하지 못했습니다")
    elif (found := evidence_row(ev, pages[page], s.register_)) is not None and table_row(found):
        row = found
    else:  # 칸이 여러 줄 · 병합으로 흩어진 표 — 낱말이 쪽에 있는지
        number, every = evidence_tokens(ev, pages[page])
        if not number:
            yield issue("EVIDENCE", f"근거 원문의 번호가 {page}쪽 글자에 없습니다")
        elif not every:
            yield issue("EVIDENCE", f"근거 원문 일부가 {page}쪽 글자에 없습니다", "review")
    if table_row(row):
        factor = yield from _table_row_checks(p, row, d)
    else:
        yield from _generic_checks(p, row)
    # 사전 · 단위 변환
    std = d.points.get(pid)
    if p.kind == "unclassified":
        if pid != f"unclassified_{s.register_}":
            yield issue("DICTIONARY", f"미분류 이름은 unclassified_{s.register_}여야 합니다")
    elif std is None:
        yield issue("DICTIONARY", f"{pid}는 표준 포인트 사전에 없습니다")
    if std and p.unit != std.unit:
        yield issue("UNIT", f"화면 단위는 {std.unit}인데 {p.unit}")
    if (want_units := d.bacnet_units(p.unit)) and p.bacnet.units != want_units:
        yield issue("UNIT", f"BACnet 단위는 {want_units}인데 {p.bacnet.units}")
    # 계산식 — a·raw + b·giga 꼴만, 계수를 단위 변환 · 배율 · 비고의 Giga 합산과 비교
    g = _GIGA.search(row)
    if (terms := linear_terms(p.transform.expr)) is None:
        yield issue("TRANSFORM", f"지원하지 않는 식입니다: {p.transform.expr!r}")
        return
    raw_k, giga_k = terms
    want_giga = GIGA_MULTIPLIER * (factor or 1.0) if g else 0.0
    giga_in, want_in = p.transform.inputs.giga, register_to_address(int(g.group(1))) if g else None
    if factor is not None and not math.isclose(raw_k, factor, rel_tol=1e-9):
        yield issue("UNIT", f"raw 계수는 {factor}(단위 변환 · 배율)인데 {raw_k}")
    if g and giga_k == 0:
        yield issue("TRANSFORM", f"비고의 Giga 카운터({g.group(1)}) 합산이 식에 없습니다")
    elif not math.isclose(giga_k, want_giga):
        yield issue("TRANSFORM", f"giga 계수는 {want_giga}인데 {giga_k}")
    elif want_in:  # 비고의 카운터 번호 → 주소 · 읽기 fc · 자료형 (30531 → fc 4 · 530 · uint16)
        address, fcs = want_in
        if giga_in.address != address:
            yield issue("TRANSFORM", f"Giga 입력 주소는 {address}인데 {giga_in.address}")
        if giga_in.fc not in fcs:
            yield issue("TRANSFORM", f"Giga 입력 fc는 {sorted(fcs)}인데 {giga_in.fc}")
        if giga_in.type != GIGA_INPUT_TYPE:
            yield issue("TRANSFORM", f"Giga 입력 자료형은 {GIGA_INPUT_TYPE}인데 {giga_in.type}")


def _spans(p: Point) -> tuple[str, int, int]:
    return _FC_SPACE.get(p.source.fc, "?"), p.source.address, p.source.address + p.source.count


def _check_profile(
    doc: ProfileDoc, d: Dictionary, max_read: int, rows: list[str]
) -> Iterable[Issue]:
    seen: set[str] = set()
    for p in doc.points:
        if p.point_id in seen:
            yield Issue("DUPLICATE_ID", "error", "같은 표준 이름이 두 번 있습니다", p.point_id)
        seen.add(p.point_id)
    # 번호 겹침 — 두 칸 값이 다음 번호와 겹치는지
    kinds = {p.point_id: p.kind for p in doc.points}
    by_space: dict[str, list[tuple[int, int, str]]] = defaultdict(list)
    for p in doc.points:
        space, start, end = _spans(p)
        by_space[space].append((start, end, p.point_id))
    for spans in by_space.values():
        spans.sort()
        end_a, a = -1, ""
        for start_b, end_b, b in spans:
            if (
                start_b < end_a
            ):  # 표준 포인트끼리면 error, 미분류와 겹치면 확인 필요 (문서가 같은 칸을 두 표에 적기도 함)
                level: Level = "error" if kinds[a] != "unclassified" != kinds[b] else "review"
                yield Issue("OVERLAP", level, f"{a}의 칸이 {b}(주소 {start_b})와 겹칩니다", b)
            if end_b > end_a:
                end_a, a = end_b, b
    # 읽기 묶음
    blocks = [b for b in doc.read_blocks if len(b) == 2]
    if len(blocks) != len(doc.read_blocks):
        yield Issue("READ_BLOCK", "error", "읽기 묶음은 [시작 주소, 칸 수]입니다")
    for start, n in blocks:
        if not 0 < n <= max_read:
            yield Issue("READ_BLOCK", "error", f"묶음 [{start}, {n}]: 칸 수는 1~{max_read}")
    for p, row in zip(doc.points, rows, strict=True):  # 근거 행(쪽의 표 행)의 형식으로 판정
        _, s, e = _spans(p)
        if (
            p.access != "write"
            and readable_format(row, p.source.type, p.source.count)
            and not any(b0 <= s and e <= b0 + n for b0, n in blocks)
        ):
            yield Issue("READ_BLOCK", "error", f"주소 {s}~{e - 1}이 읽기 묶음 밖입니다", p.point_id)
    if missing := [r for r in d.required if r not in seen]:  # 매뉴얼에 없는 장비도 있음 → 사람 확인
        yield Issue("REQUIRED", "review", f"필수 값이 없습니다: {', '.join(missing)}")


def _check_facts(facts: Iterable[ManualFact]) -> Iterable[Issue]:
    """문서 안 모순 — 같은 설정이 두 값이면 고르지 않고 '확인 필요'."""
    by_key: dict[str, list[ManualFact]] = defaultdict(list)
    for f in facts:
        by_key[f.key].append(f)
    for key, fs in by_key.items():
        if len({_collapse_spaces(f.value) for f in fs}) > 1:
            where = " ↔ ".join(f"{f.page}쪽 {f.value!r}" for f in fs)
            yield Issue("CONTRADICTION", "review", f"확인 필요 — {key}: {where}")


def validate_profile(
    doc: ProfileDoc,
    pages: Mapping[int, str] | None,
    facts: Iterable[ManualFact] = (),
    *,
    dictionary: Dictionary | None = None,
    max_read: int = MAX_READ,
    cells: Iterable[TableRow] = (),
) -> list[Issue]:
    """규칙 검사. pages = 쪽 번호 → 쪽 글자 (필수 — 없으면 근거를 확인하지 못해 error).
    cells = Excel 표 줄(`parse_excel_manual` 결과) — 근거의 (시트, 줄)이 같은 포인트는 쪽 글자 대신 셀로 검사."""
    d = dictionary or get_dictionary()
    by_pos = {(c.page, c.row): c for c in cells}
    found = [by_pos.get((p.evidence.page, p.evidence.row)) for p in doc.points]
    issues = [
        i for p, c in zip(doc.points, found, strict=True) for i in _check_point(p, d, pages, c)
    ]
    if pages is None:
        issues.append(Issue("EVIDENCE", "error", "쪽 글자가 없어 근거 원문을 확인하지 못했습니다"))
    page = pages or {}
    rows = [  # 근거 행 (Excel이면 셀로 만든 행, 쪽에서 못 찾으면 근거 원문)
        (cells_row(c) if c else None)
        or evidence_row(p.evidence.text, page.get(p.evidence.page, ""), p.source.register_)
        or p.evidence.text
        for p, c in zip(doc.points, found, strict=True)
    ]
    issues += _check_profile(doc, d, max_read, rows)
    issues += _check_facts(facts)
    return issues


def errors(issues: Iterable[Issue]) -> list[Issue]:
    return [i for i in issues if i.level == "error"]
