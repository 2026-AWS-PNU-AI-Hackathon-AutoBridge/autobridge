"""표 칸 정리 — 병합 칸 · 머리글 의미 (코드 100%, PDF · Excel 공용).

PDF 표 추출(pdfplumber)은 병합 칸을 None으로 돌려줍니다. 가로 병합(한 칸이 여러 열을 덮음)은 열을 하나로 접고,
세로 병합(한 칸이 여러 줄을 덮음, 예: 'Value weight: Volt*10'이 전압 6줄에 걸침)은 위 칸 값을 이어 받습니다.
머리글은 낱말 규칙으로 표 칸 이름(register · address · name · unit · format · access · scale · words …)에 붙입니다.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Sequence

FILL = object()  # 세로 병합으로 덮인 칸 — 위 칸 값을 이어 받음

# 머리글 낱말 → 칸 이름. 위에서부터 먼저 맞는 규칙 (공백 · 기호를 뺀 소문자로 비교)
_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("swap", re.compile(r"^swap")),
    (
        "words",
        re.compile(
            r"(registers|words|regs)$|length\(?words|^length$|^len$|^size$|^size\(words|워드수|레지스터수"
        ),
    ),
    ("byte", re.compile(r"^bytes?$|byte수|^size\(bytes")),
    ("scale", re.compile(r"resolution|scal(e|ing)|multiplier|^factor|weight|배율|분해능")),
    ("unit", re.compile(r"^(eng\.?)?units?$|^단위|engunit$")),
    ("format", re.compile(r"format|datatype|^type$|자료형|형식|데이터타입")),
    ("access", re.compile(r"access|^r/?w$|\(r/w|permission|read/?write|속성|^mode$")),
    ("range", re.compile(r"range|범위")),
    ("note", re.compile(r"^notes?$|비고|remark|comment|^details?$|description|설명")),
    ("name", re.compile(r"name|parameter|variable|quantity|measurement|item|이름|항목|명칭|내용")),
    (
        "register",
        re.compile(r"register|^reg|modic[oa]n|address|addr|offset|주소|번지|레지스터|^번호$"),
    ),
]
_ADDRESSISH = ("register", "address")
MAX_HEADER_CHARS = 30  # 머리글 칸이 이보다 길면 설명 글로 봄


def key(text: str | None) -> str:
    return re.sub(r"[\s_:]+", "", (text or "")).lower()


def header_field(text: str | None) -> str | None:
    """머리글 칸 하나 → 칸 이름. 모르면 None. 'VARIABLE ENG. UNIT'처럼 이름 · 단위를 한 칸에 적으면 name_unit."""
    k = key(text)
    if not k or len(k) > MAX_HEADER_CHARS or re.fullmatch(r"[\d.\-]+", k):
        return None
    if re.search(r"variable|name|parameter", k) and re.search(r"unit", k):
        return "name_unit"
    return next((f for f, rx in _RULES if rx.search(k)), None)


def header_map(cells: Sequence[str | None]) -> dict[int, str] | None:
    """머리글 줄이면 {열 번호: 칸 이름}. 번호 · 주소 열이 하나 이상, 아는 칸 3개 이상, 숫자뿐인 칸이 없어야.
    번호 · 주소 열이 둘 이상이면 앞 열이 register, 다음 열이 address (둘의 관계는 core/addressing이 판정)."""
    if any(re.fullmatch(r"\s*-?\d+(\.\d+)?\s*", c or "") for c in cells):
        return None
    found: dict[int, str] = {}
    used: set[str] = set()
    for i, c in enumerate(cells):
        f = header_field(c)
        if f == "register" and "register" in used:
            f = "address"
        if f is None or f in used:
            continue
        found[i] = f
        used.add(f)
    ok = len(found) >= 3 and any(f in _ADDRESSISH for f in found.values())
    if (
        ok and "address" in used
    ):  # 'Address | Register' 순서 — 이름이 말하는 대로 (AI 읽기도 이름으로 적음)
        reg, addr = (next(i for i, f in found.items() if f == x) for x in ("register", "address"))
        if _address_named(cells[reg]) and _register_named(cells[addr]):
            found[reg], found[addr] = "address", "register"
    if ok and list(found.values()).count("register") == 1 and "address" not in used:
        # 번호 · 주소 열이 하나뿐: 'Address' · 'Offset'은 0부터 센 통신 주소, 'Register' · '번호'는 매뉴얼 번호
        col = next(i for i, f in found.items() if f == "register")
        if re.search(r"address|addr|offset", key(cells[col])) and not re.search(
            r"reg|modic", key(cells[col])
        ):
            found[col] = "address"
    return found if ok else None


def _register_named(text: str | None) -> bool:
    k = key(text)
    return bool(re.search(r"reg|modic|번호", k)) and not re.search(r"addr|offset|주소", k)


def _address_named(text: str | None) -> bool:
    k = key(text)
    return bool(re.search(r"addr|offset|주소", k)) and not re.search(r"reg|modic|번호", k)


def _col_x0(rows) -> list[float | None]:
    n = max(len(r.cells) for r in rows)
    out: list[float | None] = []
    for j in range(n):
        xs = [r.cells[j][0] for r in rows if j < len(r.cells) and r.cells[j] is not None]
        out.append(min(xs) if xs else None)
    return out


def logical_rows(table, **text_options) -> list[list]:
    """pdfplumber Table → 줄마다 논리 칸 글자 (가로 병합은 한 칸으로, 세로 병합으로 덮인 칸은 FILL).

    논리 열은 가장 흔한 줄 모양(칸이 시작하는 열 · 끝나는 열)으로 정합니다. 머리글처럼 더 잘게 나뉜 줄은
    그 논리 열 안의 글자를 이어 붙입니다. text_options: 칸 글자 뽑기 인자 (core/pdf_text)."""
    rows, text = table.rows, table.extract(**text_options)
    if not rows:
        return []
    x0 = _col_x0(rows)
    n = len(x0)
    spans: list[list[tuple[int, int]]] = []
    for r in rows:
        mine = []
        for j, box in enumerate(r.cells):
            if box is None:
                continue
            end = j + 1
            while end < n and x0[end] is not None and x0[end] < box[2] - 1:
                end += 1
            mine.append((j, end))
        spans.append(mine)
    layout = Counter(tuple(s) for s in spans if len(s) >= 2).most_common(1)
    cols = list(layout[0][0]) if layout else [(j, j + 1) for j in range(n)]
    out = []
    for r_spans, cells in zip(spans, text, strict=True):
        row: list = []
        for s, e in cols:
            inside = [cells[j] for j, _ in r_spans if s <= j < e and cells[j]]
            if inside:
                row.append(" ".join(c.strip() for c in inside))
            elif any(a < s < b for a, b in r_spans) or any(a == s for a, _ in r_spans):
                row.append("")  # 왼쪽 칸이 가로로 덮음 · 빈 칸
            else:
                row.append(FILL)
        out.append(row)
    return out


def fill_down(rows: list[list], above: list | None = None) -> list[list[str | None]]:
    """FILL 칸을 같은 열의 위 줄 값으로 채움. above: 앞 쪽에서 이어지는 표의 마지막 줄."""
    out: list[list[str | None]] = []
    prev = above
    for r in rows:
        filled = [
            (prev[i] if prev is not None and i < len(prev) else None) if c is FILL else c
            for i, c in enumerate(r)
        ]
        out.append(filled)
        prev = filled
    return out
