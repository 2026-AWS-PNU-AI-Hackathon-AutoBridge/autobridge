"""표기 해석 — 제조사마다 다르게 적는 자료형 · 속성 · 배율 · 단위 · 워드 순서 · 주소 글자를 한 가지 뜻으로 (코드 100%).

모두 작은 순수 함수입니다. 모르는 표기는 None — 짐작하지 않고, 부르는 쪽이 "확인 필요"로 둡니다.
"""

from __future__ import annotations

import difflib
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass

# 자료형 → 칸 수 (계약 Point.source.type). 64bit는 에너지 누적값에 흔함
TYPE_WORDS = {
    "uint16": 1, "int16": 1, "uint32": 2, "int32": 2, "float32": 2,
    "uint64": 4, "int64": 4, "float64": 4,
}  # fmt: skip
# 붙여 쓴 소문자 표기(공백 · _ · - · 괄호 안 설명 뺌) → 자료형
_TYPE_NAMES = {
    "uint16": "uint16", "int16u": "uint16", "u16": "uint16", "word": "uint16",
    "unsignedshort": "uint16", "unsignedint16": "uint16", "unsigned16": "uint16", "ushort": "uint16",
    "int16": "int16", "int16s": "int16", "sint16": "int16", "s16": "int16", "short": "int16",
    "signedshort": "int16", "signed16": "int16",
    "uint32": "uint32", "int32u": "uint32", "u32": "uint32", "dword": "uint32", "udint": "uint32",
    "unsignedlong": "uint32", "ulong": "uint32", "unsigned32": "uint32", "unsignedint32": "uint32",
    "int32": "int32", "int32s": "int32", "sint32": "int32", "s32": "int32", "dint": "int32",
    "long": "int32", "signedlong": "int32", "signed32": "int32",
    "float": "float32", "float32": "float32", "real": "float32", "single": "float32",
    "ieee754": "float32", "ieee754sp": "float32", "fp32": "float32", "singleprecisionfloat": "float32",
    "uint64": "uint64", "int64u": "uint64", "u64": "uint64", "ulint": "uint64", "unsigned64": "uint64",
    "unsignedlonglong": "uint64", "qword": "uint64",
    "int64": "int64", "int64s": "int64", "s64": "int64", "lint": "int64", "signed64": "int64",
    "double": "float64", "float64": "float64", "lreal": "float64", "ieee754dp": "float64",
}  # fmt: skip
_SIGN_ONLY = {"unsigned": "uint", "signed": "int"}  # 크기는 같은 줄의 워드 · 바이트 수로
_TOKEN = re.compile(r"[A-Za-z][A-Za-z0-9]*(?:\s+(?:16|32|64)\b)?")


def _squash(text: str) -> str:
    return re.sub(r"[\s_\-]+", "", re.sub(r"\(.*?\)", "", text)).lower()


def parse_type(text: str | None, words: int | None = None) -> str | None:
    """형식 칸 글자 → 자료형. 'UINT 16' · 'Int32' · 'Float' · 'Unsigned Long' · 'INT16U' · 'Double'.
    크기를 모르는 'Unsigned' · 'Signed'는 워드 수(words)가 1 · 2 · 4일 때만. 모르면 None."""
    t = _squash(text or "")
    if t in _TYPE_NAMES:
        return _TYPE_NAMES[t]
    if t in _SIGN_ONLY and words in (1, 2, 4):
        return f"{_SIGN_ONLY[t]}{16 * words}"
    return None


_STRICT_NAMES = {"dword", "udint", "dint", "ulint", "lint", "lreal", "qword", "ieee754"}


def close_type(text: str | None) -> str | None:
    """한 글자가 빠지거나 바뀐 자료형 표기('Foat32' · 'Uint3 2')를 가장 가까운 크기 있는 이름으로. 모르면 None.
    오타를 고친 값이라 부르는 쪽은 확인 필요로 둡니다."""
    t = _squash(text or "")
    if not re.search(r"\d", t) or t in _TYPE_NAMES:
        return None
    sized = [k for k in _TYPE_NAMES if re.search(r"\d", k) and len(k) > 4]
    near = difflib.get_close_matches(t, sized, n=2, cutoff=0.85)
    return _TYPE_NAMES[near[0]] if near and len({_TYPE_NAMES[n] for n in near}) == 1 else None


def type_tokens(text: str) -> set[str]:
    """글 안에서 알아본 자료형 이름들 (근거 원문 검사용). 'Unsigned Long' · 'UINT 16'처럼 띄어 쓴 이름도.
    숫자가 든 이름(INT32 · Float32)이나 암호(DWORD)가 있으면 그것만 — 'Real-time' · 'Single phase'의 일반 낱말은 뺌."""
    strict, loose = set(), set()
    pair = re.compile(r"\b(unsigned|signed)\s+(long|short)\b", re.I)
    for a, b in pair.findall(text):
        strict.add(_TYPE_NAMES[(a + b).lower()])
    for m in _TOKEN.finditer(pair.sub(" ", text)):
        word = _squash(m.group(0))
        if (t := _TYPE_NAMES.get(word)) and len(word) > 3:
            (strict if re.search(r"\d", word) or word in _STRICT_NAMES else loose).add(t)
    return strict or loose


def parse_access(text: str | None) -> str | None:
    """속성 표기 → read · write · read_write. R · RO · PR(private read) · RW · PRW · W · Read/Write · 읽기."""
    t = re.sub(r"[\s_.\-]+", "", (text or "")).lower()
    if not t:
        return None
    words = {
        "read": "read",
        "readonly": "read",
        "읽기": "read",
        "write": "write",
        "writeonly": "write",
        "쓰기": "write",
        "readwrite": "read_write",
        "read/write": "read_write",
        "읽기/쓰기": "read_write",
        "읽기쓰기": "read_write",
    }
    if t in words:
        return words[t]
    if re.fullmatch(r"[prwo/]{1,4}", t):  # 짧은 속성 암호 (P = private, O = only)
        r, w = "r" in t, "w" in t
        return "read_write" if r and w else "read" if r else "write" if w else None
    return None


@dataclass(frozen=True)
class Scale:
    factor: float  # 레지스터 값 × factor = 그 줄 단위의 값
    unit: str | None  # 배율 표기에 든 단위 (Volt*10 → Volt)
    assumed: bool = False  # PT · CT 비율 같은 설정값을 1로 둔 계산


_WEIGHT = re.compile(  # Volt*10 · kWh*10 · Ampere x 1000 — 값이 단위의 N배로 들어옴
    r"(?<![\w.])([A-Za-z%°][A-Za-z%°()+\-]{0,10}?)(?:\s*[*×]\s*|\s+[xX]\s+)(\d+(?:\.\d+)?)(?![\w.])"
)
_FACTOR = re.compile(  # Resolution: 0.01 · Scale 0.1 · Multiplier ×10 · 배율 0.1 · x0.1 · /10
    r"(?:resolution|scal(?:e|ing)|multiplier|factor|weight|배율|분해능|계수)\s*[:=]?\s*"
    r"(?:[*×xX]\s*)?(\d+(?:\.\d+)?(?:[eE]-?\d+)?)",
    re.I,
)
_RATIO = re.compile(r"\(?\s*(?:PT|CT|VT)\s*\d?\s*/\s*(?:PT|CT|VT)\s*\d?\s*\)?", re.I)
# 'U=Rx*(PT1/PT2)/10' · 'P=[Rx*…]/1000' · 'Rx/10' — 레지스터 값 기호(R · Rx · Raw)로 시작하는 식
_FORMULA = re.compile(r"(?:=|^)\s*([\[(\s]*R(?:x|aw)?\b.*)$", re.I)
_RAW = re.compile(r"^([\[(\s]*)R(?:x|aw)?\b", re.I)


def parse_scale(text: str | None) -> Scale | None:
    """배율 표기 → 레지스터 값에 곱할 수. 표기가 없거나 모르면 None (배율 1로 짐작하지 않음).

    - 'Value weight: Volt*10' · 'kWh*10' → 0.1 (값이 단위의 10배로 들어옴)
    - 'Resolution 0.01' · 'Scale: 0.1' · 배율 칸의 숫자 '0.01' → 0.01
    - 'U=Rx*(PT1/PT2)/10' → 0.1, PT · CT 비율은 1로 두고 assumed=True
    """
    t = (text or "").strip()
    if not t:
        return None
    if re.fullmatch(r"[*×xX]?\s*\d+(?:\.\d+)?(?:[eE]-?\d+)?", t):  # 배율 칸에 수만
        return Scale(float(re.sub(r"^[*×xX]\s*", "", t)), None)
    if re.fullmatch(r"/\s*\d+(?:\.\d+)?", t):
        return Scale(1 / float(t[1:].strip()), None)
    if m := _FORMULA.search(t):
        # 식 뒤에 붙은 다른 칸 글(' / 형식 원문: Float' · '; …')은 떼어 냄
        head = re.split(r"\s+/\s+(?=\D)|;|,|\s{2,}", m.group(1).strip())[0]
        expr = _RAW.sub(r"\g<1>1", head).replace("%", "")
        assumed = bool(_RATIO.search(expr))
        expr = _RATIO.sub("1", expr).translate(str.maketrans("[]×÷", "()*/"))
        if re.fullmatch(r"[\d.*/()\s]+", expr):
            try:
                return Scale(float(_arith(expr)), None, assumed)
            except (ValueError, ZeroDivisionError, IndexError):
                pass  # 식 꼴이 아니면 다른 표기로
    if m := _FACTOR.search(t):
        return Scale(float(m.group(1)), None)
    if m := _WEIGHT.search(t):
        n = float(m.group(2))
        return Scale(1 / n, m.group(1).strip()) if n else None
    return None


def _arith(expr: str) -> float:
    """'1*1/10' 같은 곱 · 나눗셈 · 괄호만 (eval 없이)."""
    tokens = re.findall(r"\d+(?:\.\d+)?|[*/()]", expr)

    def term(i: int) -> tuple[float, int]:
        if tokens[i] == "(":
            v, i = prod(i + 1)
            return v, i + 1  # ')'
        return float(tokens[i]), i + 1

    def prod(i: int) -> tuple[float, int]:
        v, i = term(i)
        while i < len(tokens) and tokens[i] in "*/":
            w, j = term(i + 1)
            v, i = (v * w if tokens[i] == "*" else v / w), j
        return v, i

    value, end = prod(0)
    if end != len(tokens):
        raise ValueError(expr)
    return value


_UNIT_LABEL = re.compile(r"(?:단위|unit|units)\s*[:=]\s*([A-Za-z%°][A-Za-z0-9%°/]*)", re.I)


def unit_in_text(text: str | None) -> str | None:
    """설명 문장 안의 단위 ('A상의 상전압. 단위: V' · 'Unit: kWh'). 없으면 None."""
    m = _UNIT_LABEL.search(text or "")
    return m.group(1) if m else None


def leading_unit(text: str | None, known: Iterable[str]) -> str | None:
    """'V L1-N' · 'kWh(+) TOT'처럼 이름 앞에 붙은 단위 (이름 · 단위를 한 칸에 적는 표). known: 단위 이름들 (dict면 열쇠)."""
    parts = (text or "").split()
    if len(parts) < 2:
        return None
    bare = re.sub(r"\(.*?\)$", "", parts[0])
    return bare if bare.lower() in {k.lower() for k in known} else None


# 워드 순서 문장 — 2워드 이상 값이 어느 워드부터인지 (바이트 순서 문장 MSB/LSB는 보지 않음)
_LOW_FIRST = re.compile(
    r"LSW\s*(?:first|->|→|-+>|to)\s*(?:MSW)?|low(?:er)?[\s-]*(?:order\s+)?word\s+first|"
    r"little[\s-]*endian|word\s*swap(?:ped)?|하위\s*(?:워드|word)[가이]?\s*(?:먼저|낮은)|\bCDAB\b",
    re.I,
)
_HIGH_FIRST = re.compile(
    r"MSW\s*(?:first|->|→|-+>|to)\s*(?:LSW)?|high(?:er)?[\s-]*(?:order\s+)?(?:word|register)\s+first|"
    r"big[\s-]*endian|상위\s*(?:워드|word)[가이는]?\s*낮은|most\s+significant\s+(?:word|register)\s+first|"
    r"\bABCD\b",
    re.I,
)
_OPTION = re.compile(
    r"\s*\d+\s*[:=)]\s"
)  # 설정 보기 목록 줄 ('0: Big endian', '1: Little endian') — 규칙 문장이 아님
_WORDISH = re.compile(r"word|register|워드|레지스터|int32|uint32|float|32\s*-?\s*bit", re.I)


@dataclass(frozen=True)
class WordOrder:
    order: str  # ABCD (상위 워드 먼저) · CDAB (하위 워드 먼저)
    page: int
    text: str


def document_word_order(pages: Mapping[int, str]) -> WordOrder | None:
    """문서 글(쪽 · 시트)에서 2워드 값의 워드 순서 문장. 앞 2줄 안에 워드 · 레지스터 말이 있어야 하고, 설정 보기
    목록 줄은 빼며, 문장이 서로 다르면(상위 먼저 ↔ 하위 먼저) None — 고르지 않음."""
    found: list[WordOrder] = []
    for n in sorted(pages):
        lines = pages[n].splitlines()
        for i, line in enumerate(lines):
            near = " ".join(lines[max(0, i - 2) : i + 1])
            if not _WORDISH.search(near) or _OPTION.match(line):
                continue
            if _LOW_FIRST.search(line):
                found.append(WordOrder("CDAB", n, line.strip()))
            elif _HIGH_FIRST.search(line):
                found.append(WordOrder("ABCD", n, line.strip()))
    orders = {f.order for f in found}
    return found[0] if len(orders) == 1 else None


# ── 주소 글자 ───────────────────────────────────────────────────────────────────
_HEX_SUFFIX = re.compile(r"([0-9][0-9A-Fa-f]*|[0-9A-Fa-f]{4,})[hH]")
_HEX_PREFIX = re.compile(r"0[xX]([0-9A-Fa-f]+)")
_RANGE = re.compile(r"^\s*(\S+?)\s*(?:-|–|—|~|to)\s*(\S+)\s*$")


def has_hex_mark(text: str | None) -> bool:
    """16진임이 글자에 드러남: 뒤 h · 앞 0x · A~F 글자."""
    t = (text or "").strip()
    if m := _RANGE.match(t):
        t = m.group(1)
    return bool(
        _HEX_SUFFIX.fullmatch(t)
        or _HEX_PREFIX.fullmatch(t)
        or re.fullmatch(r"[0-9]*[A-Fa-f][0-9A-Fa-f]*", t)
    )


def parse_address(text: str | None, hex_column: bool = False) -> int | None:
    """주소 · 번호 칸 → 수. '300001' · '0000h' · '0x1F' · '500C' · 범위 '4000H-4001H'(시작).
    hex_column: 이 열이 16진 열(머리글 · 다른 칸의 표기로 앎)이면 표시 없는 '5000'도 16진."""
    t = (text or "").strip()
    if m := _RANGE.match(t):
        t = m.group(1)
    if m := _HEX_SUFFIX.fullmatch(t):
        return int(m.group(1), 16)
    if m := _HEX_PREFIX.fullmatch(t):
        return int(m.group(1), 16)
    if re.fullmatch(r"\d+", t):
        return int(t, 16) if hex_column else int(t)
    if hex_column and re.fullmatch(r"[0-9A-Fa-f]+", t):
        return int(t, 16)
    return None


def address_span(text: str | None, hex_column: bool = False) -> int | None:
    """범위 표기 '4000H-4001H' · '16384-16385'의 칸 수 (끝 포함). 범위가 아니면 None."""
    m = _RANGE.match((text or "").strip())
    if not m:
        return None
    a, b = parse_address(m.group(1), hex_column), parse_address(m.group(2), hex_column)
    return b - a + 1 if a is not None and b is not None and b >= a else None
