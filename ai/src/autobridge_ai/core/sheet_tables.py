"""시트 안 표 찾기 — 머리글 줄(1~3줄) · 좌우로 붙은 표 · 표 안 소제목 줄 (코드 100%, Excel 공용).

시트 칸은 병합을 푼 값(filled, 덮인 칸마다 같은 값)과 원래 값(raw, 왼쪽 위 칸만)을 함께 봅니다. 하위 머리글
줄(`Primary Mode | Secondary Mode`)은 원래 칸이 머리글보다 적은 글자 줄이고, 병합 제목 줄(`Va/Vab Harmonics`)은
한 값이 줄 전체를 덮은 줄입니다. 머리글 칸이 빈 열로 나뉜 구간마다 번호 열이 있으면 좌우로 붙은 표입니다.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

from autobridge_ai.core.notation import parse_address

Grid = Sequence[Sequence[str | None]]
MAX_SUB_HEADER_ROWS = 2  # 머리글 아래 하위 머리글 · 병합 제목 줄을 이만큼까지 봄
MIN_HEADER_CELLS = 3


@dataclass(frozen=True)
class SheetTable:
    header_row: int  # 머리글 첫 줄 (0부터, 시트 안)
    columns: tuple[int, int]  # 이 표가 쓰는 열 [시작, 끝)
    headers: list[str]  # 열마다 머리글 (여러 줄이면 ' / '로 이음)
    data_start: int  # 자료가 시작하는 줄 (0부터)
    data_rows: int  # 번호 칸이 있는 줄 수


def is_number(cell: str | None) -> bool:
    """수 · 주소 칸: 10진 · 소수 · 0x · 뒤 h · 범위의 시작('4000H-4001H' · '16384-16385')."""
    if cell is None:
        return False
    return bool(re.fullmatch(r"-?\d+(\.\d+)?|0[xX][0-9A-Fa-f]+", cell)) or (
        parse_address(cell) is not None
    )


def _cells(row: Sequence[str | None], cols: range) -> list[str]:
    return [c for j in cols if j < len(row) and (c := row[j]) is not None]


def is_label(row: Sequence[str | None], cols: range) -> bool:
    """병합 제목 줄 — 글자 칸이 하나의 값뿐 (병합을 풀면 같은 값이 여러 칸)."""
    got = _cells(row, cols)
    return bool(got) and len(set(got)) == 1 and not is_number(got[0])


def _header_like(row: Sequence[str | None], cols: range) -> bool:
    got = _cells(row, cols)
    # 머리글 칸 사이에 숫자가 조금 섞일 수 있음(제품 열 머리 "32") — 숫자가 1/5을 넘으면 자료 줄
    return len(set(got)) >= MIN_HEADER_CELLS and sum(map(is_number, got)) * 5 <= len(got)


def _is_data(row: Sequence[str | None], cols: Sequence[int]) -> bool:
    return any(j < len(row) and is_number(row[j]) for j in cols)


def _segments(header: Sequence[str | None], width: int) -> list[range]:
    """머리글 칸이 빈 열로 나뉜 구간들."""
    out, start = [], None
    for j in range(width + 1):
        filled = j < width and j < len(header) and header[j] is not None
        if filled and start is None:
            start = j
        elif not filled and start is not None:
            out.append(range(start, j))
            start = None
    return out


def _table_at(filled: Grid, raw: Grid, i: int, cols: range) -> SheetTable | None:
    """i줄이 cols 구간 표의 머리글이면 그 표. 바로 아래(빈 줄 건너뜀)에 하위 머리글 · 병합 제목 줄이
    MAX_SUB_HEADER_ROWS줄까지 올 수 있고, 그다음 줄이 자료 줄이어야 합니다. 하위 머리글은 원래 칸이
    머리글보다 적은 글자 줄만 — 칸이 더 많은 줄은 진짜 머리글이라 i줄은 제목 · 문서 정보입니다."""
    if not _header_like(filled[i], cols):
        return None
    own = len(_cells(raw[i], cols))
    heads = [j for j in cols if j < len(filled[i]) and filled[i][j] is not None]
    subs: list[int] = []
    k = i + 1
    while k < len(filled):
        row = filled[k]
        if not _cells(row, cols):
            k += 1
            continue
        if _is_data(row, heads):
            break
        if len(subs) >= MAX_SUB_HEADER_ROWS or len(_cells(raw[k], cols)) >= own:
            return None
        subs.append(k)
        k += 1
    if k >= len(filled):
        return None
    names = []
    for j in cols:
        parts = [filled[i][j] if j < len(filled[i]) else None]
        parts += [
            filled[s][j] for s in subs if not is_label(filled[s], cols) and j < len(filled[s])
        ]
        names.append(" / ".join(dict.fromkeys(p for p in parts if p)))
    count = sum(_is_data(r, heads) for r in filled[k:])
    return SheetTable(i, (cols.start, cols.stop), names, k, count)


def find_tables(filled: Grid, raw: Grid, scan_rows: int) -> list[SheetTable]:
    """앞 scan_rows줄 안 첫 머리글의 표들. 머리글이 빈 열로 나뉘고 구간 둘 이상이 각각 표이면(좌우로 붙은 표)
    구간마다 따로, 아니면 시트 전체 폭의 표 하나."""
    width = max((len(r) for r in filled), default=0)
    for i in range(min(len(filled), scan_rows)):
        whole = _table_at(filled, raw, i, range(width))
        if whole is None:
            continue
        parts = [t for s in _segments(filled[i], width) if (t := _table_at(filled, raw, i, s))]
        return parts if len(parts) >= 2 else [whole]
    return []


def row_label(row: Sequence[str | None], cols: range) -> str | None:
    """표 안 소제목 줄('Va/Vab Harmonics' · 'MIN')이면 그 글자."""
    return _cells(row, cols)[0] if is_label(row, cols) else None
