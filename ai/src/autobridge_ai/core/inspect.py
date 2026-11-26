"""inspect_document — 문서 종류 · 쪽 수 · 표가 있는 쪽 · 쪽 묶음 (코드 100%, docs/ai/features/reading.md 6-3).

판별은 코드 규칙만 씁니다. 어떤 규칙으로 정했는지 `reasons`에 남깁니다.
"""

from __future__ import annotations

import csv
import io
import re
import zipfile
from pathlib import Path
from typing import Literal

import openpyxl
import pdfplumber
from openpyxl.utils.exceptions import InvalidFileException
from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

from autobridge_ai.core.parse_pdf import extract_code_rows
from autobridge_ai.core.pdf_text import table_settings, text_options

DocType = Literal["text_pdf", "scanned_pdf", "excel", "bacnet_list", "unknown"]

SCANNED_CHARS_PER_PAGE = 30  # 쪽당 뽑히는 글자가 이보다 적으면 스캔으로 봄
GROUP_SIZE = 4  # 표가 있는 쪽을 4쪽씩, 앞 묶음의 마지막 쪽을 1쪽 겹쳐 (docs/ai/architecture.md 2절)
HEADER_SCAN_ROWS = 20  # 표 머리글을 찾는 앞쪽 줄 수
REGISTER_WORDS = re.compile(r"register|address|addr|주소|번지")  # 레지스터 표 후보 머리글 열쇠말
# 표 쪽이 이보다 많은 문서는 표준 포인트 후보 줄이 있는 쪽만 AI로 다시 읽음 — AI 읽기는 쪽 수만큼 시간 · 토큰이 듦
# (Rootech 160쪽 표: 1,218초 · 입력 68만 토큰). 설정 · 제어 표만 있는 쪽은 프로파일에서 빠짐 (reasons에 남김)
LARGE_DOC_PAGES = 24
MAX_HEADER_CHARS = 24  # 머리글 칸이 이보다 길면 설명 글로 봄 (GIMAC 12 · 13쪽 같은 글 상자)
_NUMBER = re.compile(r"\d+|0x[0-9a-fA-F]+")
_BACNET = re.compile(r"^object(type|instance|identifier|id|name)$")


class Inspection(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    doc_type: DocType
    pages: int | None
    table_pages: list[int]
    page_groups: list[list[int]]  # 묶음마다 보낼 쪽 번호 (표가 있는 쪽만)
    table_rows: int | None
    reasons: list[str]


def page_groups(table_pages: list[int], size: int = GROUP_SIZE) -> list[list[int]]:
    """표가 있는 쪽만 4쪽씩 묶습니다. 다음 묶음은 앞 묶음의 마지막 쪽에서 시작 (1쪽 겹침).

    묶음은 쪽 번호 목록이라 표 없는 쪽은 사이에 끼지 않습니다 (예: [1, 10] → [[1, 10]]).
    """
    groups: list[list[int]] = []
    i = 0
    while i < len(table_pages):
        groups.append(table_pages[i : i + size])
        if i + size >= len(table_pages):
            break
        i += size - 1
    return groups


def _is_bacnet(sheets: list[list[list]]) -> bool:
    """어느 시트든 앞 20줄 중 한 줄에 BACnet 객체 머리글(Object Type · Object Instance 등)이 2개 이상."""
    for cells in (c for rows in sheets for c in rows[:HEADER_SCAN_ROWS]):
        keys = [re.sub(r"[^a-z]", "", str(c or "").lower()) for c in cells]
        if sum(bool(_BACNET.match(k)) for k in keys) >= 2:
            return True
    return False


def _inspect_pdf(path: Path) -> Inspection:
    with pdfplumber.open(path) as pdf:
        pages = len(pdf.pages)
        chars = sum(len(p.chars) for p in pdf.pages)
    per_page = chars / max(pages, 1)
    if per_page < SCANNED_CHARS_PER_PAGE:
        reason = f"글자 {chars}개 / {pages}쪽 = 쪽당 {per_page:.0f} < {SCANNED_CHARS_PER_PAGE}"
        return _plain("scanned_pdf", ["PDF 시작 표시(%PDF-)", reason], pages)
    rows = extract_code_rows(path)
    code_pages = sorted({r.page for r in rows})
    candidates, continued = _candidate_pages(path, set(code_pages))
    reasons = ["PDF 시작 표시(%PDF-)", f"쪽당 글자 {per_page:.0f} ≥ {SCANNED_CHARS_PER_PAGE}"]
    table_rows: int | None = len(rows) if code_pages else None  # 코드가 센 줄 수
    if code_pages:
        reasons.append(f"레지스터 표 머리글 아래 번호 줄 {len(rows)}개 (쪽 {code_pages})")
    if extra := sorted(set(candidates) - set(code_pages)):
        reasons.append(f"코드가 못 읽은 레지스터 표 후보 쪽 {extra}도 AI 읽기 대상으로")
    if continued:
        reasons.append(f"후보 표가 머리글 없이 이어지는 쪽 {continued} (열 수 · 번호 열이 같음)")
    table_pages = sorted(set(code_pages) | set(candidates))
    if len(table_pages) > LARGE_DOC_PAGES and code_pages:
        from autobridge_ai.core.standardize import pages_with_candidates

        keep = pages_with_candidates(rows) | (set(candidates) - set(code_pages))
        if keep and len(keep) < len(table_pages):
            reasons.append(
                f"표 쪽 {len(table_pages)}개 중 표준 포인트 후보 줄이 있는 쪽 {len(keep)}개만 AI로 읽음 "
                f"(설정 · 제어 표 쪽 {len(table_pages) - len(keep)}개는 프로파일에서 뺌)"
            )
            table_pages = sorted(keep)
    if (
        not table_pages
    ):  # 표 후보가 없으면 글 줄에 레지스터 줄이 보이는 쪽, 그것도 없으면 레지스터 표 없음
        table_pages = _register_line_pages(path)
        if not table_pages:
            return _no_register_table(path, pages, reasons)
        reasons.append(
            f"레지스터 표를 못 찾음 → 레지스터 줄 글이 보이는 쪽 {table_pages}를 AI 읽기 대상으로"
        )
    return Inspection(
        doc_type="text_pdf",
        pages=pages,
        table_pages=table_pages,
        page_groups=page_groups(table_pages),
        table_rows=table_rows,
        reasons=reasons,
    )


def _numbers(rows: list[list[str | None]], j: int) -> int:
    """j열의 숫자(10진 · 0x16진) 칸 수."""
    return sum(bool(_NUMBER.fullmatch((r[j] or "").strip())) for r in rows if j < len(r))


def _register_column(table: list[list[str | None]]) -> int | None:
    """머리글(첫 줄)의 짧은 칸에 번호 열쇠말(`REGISTER_WORDS`)이 있고, 그 열(또는 바로 옆 열) 아래 숫자
    칸이 2개 이상인 표면 숫자가 든 열 번호. 아는 머리글(HEADERS)과 무관한 후보 규칙.
    옆 열까지 보는 까닭: 병합 칸 머리글은 표 추출에서 한 칸 밀린다(Rootech Accura 2300: 머리글
    'Register'는 1열, 번호 '700'은 0열)."""
    for j, head in enumerate(table[0] if len(table) >= 3 else []):
        key = re.sub(r"\s+", "", head or "").lower()
        if len(key) > MAX_HEADER_CHARS or not REGISTER_WORDS.search(key):
            continue
        near = [k for k in (j, j - 1, j + 1) if 0 <= k < len(table[0])]
        best = max(near, key=lambda k: _numbers(table[1:], k))
        if _numbers(table[1:], best) >= 2:
            return best
    return None


def _candidate_pages(path: Path, code_pages: set[int]) -> tuple[list[int], list[int]]:
    """레지스터 표 후보가 있는 쪽 (코드 추출이 못 읽은 양식도 AI 읽기로 넘기기 위해) · 그중 이어지는 쪽.

    코드가 못 읽은 후보 쪽에서 시작해, 바로 다음 쪽부터 열 수가 같고 같은 번호 열에 숫자 칸이
    2개 이상인 표(머리글 없음 — 첫 줄도 셈)가 있으면 이어 붙이고, 조건이 깨지는 쪽에서 멈춥니다.
    """
    found: list[int] = []
    continued: list[int] = []
    cont: tuple[int, int] | None = None  # (번호 열, 열 수)
    settings = table_settings(text_options(path))
    with pdfplumber.open(path) as pdf:
        for n, page in enumerate(pdf.pages, start=1):
            tables = page.extract_tables(settings)
            hits = [(j, len(t[0])) for t in tables if (j := _register_column(t)) is not None]
            if hits:
                found.append(n)
                cont = hits[0]
            elif n in code_pages:
                pass  # 코드가 이어 읽은 쪽 — 다음 쪽도 이어지는지 계속 봄
            elif cont and any(_continues(t, cont) for t in tables):
                found.append(n)
                continued.append(n)
            else:
                cont = None
    return found, continued


_LEADING_NUMBER = re.compile(r"^\s*(\d+|0x[0-9a-fA-F]+)\b")  # 번호 · 범위(790 – 796) 칸


def _continues(table: list[list[str | None]], cont: tuple[int, int]) -> bool:
    """머리글 없이 앞 쪽 표가 이어지는지: 열 수 · 번호 열이 같거나, 앞 두 열 중 하나가 번호(범위 포함)로
    시작하는 칸이 2개 이상. 쪽이 바뀌면 병합 칸이 달리 잘려 열 수가 바뀌는 일이 많다(Rootech Accura 2300)."""
    if len(table[0]) == cont[1] and _numbers(table, cont[0]) >= 2:
        return True
    return any(
        sum(bool(j < len(r) and _LEADING_NUMBER.match(r[j] or "")) for r in table) >= 2
        for j in (0, 1)
    )


# 표 선 없이 글로 적은 레지스터 줄: 번호 뒤 60자 안에 자료형 이름 ('3000 Current A Float32')
_REGISTER_LINE = re.compile(
    r"\b(?:\d{3,6}|0x[0-9a-f]{2,4}|[0-9a-f]{4}h)\b[^\n]{0,60}?\b(?:u?int\s?(?:16|32|64)|float(?:32|64)?|dword|word|real)\b",
    re.I,
)
REGISTER_LINES_PER_PAGE = 2
_PICS = re.compile(r"protocol\s+implementation\s+conformance\s+statement|\bPICS\b|\bBIBBs?\b", re.I)
_BACNET_HEAD = re.compile(r"object\s*(id|instance|identifier|type)|^instance$", re.I)


def _register_line_pages(path: Path) -> list[int]:
    """표 선이 없어도 글 줄에 레지스터 줄(번호 · 자료형)이 2개 이상 보이는 쪽."""
    options = text_options(path)
    with pdfplumber.open(path) as pdf:
        return [
            n
            for n, page in enumerate(pdf.pages, start=1)
            if len(_REGISTER_LINE.findall(page.extract_text(**options) or ""))
            >= REGISTER_LINES_PER_PAGE
        ]


def _bacnet_objects(path: Path) -> tuple[int, list[int]]:
    """BACnet 객체 표(머리글에 Object ID · Instance · Type)의 줄 수와 쪽."""
    rows, pages = 0, []
    settings = table_settings(text_options(path))
    with pdfplumber.open(path) as pdf:
        for n, page in enumerate(pdf.pages, start=1):
            for t in page.extract_tables(settings):
                if len(t) > 1 and any(
                    _BACNET_HEAD.search(re.sub(r"\s+", " ", c or "")) for c in t[0]
                ):
                    rows += len(t) - 1
                    pages.append(n)
    return rows, sorted(set(pages))


def _no_register_table(path: Path, pages: int, reasons: list[str]) -> Inspection:
    """레지스터 표가 없는 PDF — BACnet 객체 표만 있으면 bacnet_list, PICS · 설명서면 unknown (AI로 읽지 않음)."""
    objects, where = _bacnet_objects(path)
    if objects:
        reasons.append(f"Modbus 레지스터 표 없음 · BACnet 객체 표 {objects}줄 (쪽 {where[:10]})")
        return _plain("bacnet_list", reasons, pages)
    options = text_options(path)
    with pdfplumber.open(path) as pdf:
        head = " ".join((p.extract_text(**options) or "") for p in pdf.pages[:2])
    kind = "BACnet PICS(지원 기능 체크 표)" if _PICS.search(head) else "설명 글 · 다른 표"
    reasons.append(f"레지스터 표 · 레지스터 줄을 찾지 못함 — {kind}")
    return _plain("unknown", reasons, pages)


class UnreadableDocumentError(ValueError):
    """레지스터 표를 읽을 수 없는 문서 — 작업은 이 안내 글로 끝남 (오류 코드 = 이 클래스 이름)."""


def unreadable_reason(found: Inspection) -> str:
    """읽을 수 없는 문서의 사용자 안내 (작업 오류 메시지)."""
    why = found.reasons[-1] if found.reasons else ""
    if found.doc_type == "scanned_pdf":
        return f"스캔 PDF(글자 층 없음)는 아직 읽지 못합니다 — 글자가 있는 PDF나 Excel 맵을 올려 주세요. ({why})"
    if found.doc_type == "bacnet_list":
        return (
            f"BACnet 객체 목록만 있는 문서입니다 ({why}). 이 시스템은 장비를 Modbus로 읽어 BACnet으로 "
            "내보내므로 같은 장비의 Modbus 레지스터 맵(PDF · Excel)이 필요합니다."
        )
    return (
        f"레지스터 표가 없는 문서입니다 ({why}). 장비의 Modbus 레지스터 맵(번호 · 자료형 · 단위가 적힌 "
        "PDF · Excel)을 올려 주세요."
    )


def _inspect_sheet(sheets: list[list[list]], kind: str, xlsx: bool) -> Inspection:
    """sheets: 시트마다 앞쪽 줄들 (CSV는 시트 1개)."""
    bacnet = _is_bacnet(sheets)
    reasons = [kind, "BACnet 객체 머리글 있음" if bacnet else "BACnet 객체 머리글 없음"]
    if xlsx:
        reasons.append(f"시트 {len(sheets)}개")
    doc_type: DocType = "bacnet_list" if bacnet else ("excel" if xlsx else "unknown")
    return _plain(doc_type, reasons)


def inspect_document(path: Path | str) -> Inspection:
    """파일 내용(앞 바이트)으로 판별합니다. 확장자는 믿지 않습니다."""
    path = Path(path)
    head = path.read_bytes()[:8]
    if head.startswith(b"%PDF-"):
        return _inspect_pdf(path)
    if head.startswith(b"PK\x03\x04") and zipfile.is_zipfile(path):
        try:  # 파일 객체로 열어 확장자 검사를 건너뜀
            wb = openpyxl.load_workbook(io.BytesIO(path.read_bytes()), read_only=True)
        except (KeyError, ValueError, zipfile.BadZipFile, InvalidFileException) as exc:
            return _plain("unknown", [f"zip이지만 XLSX가 아님: {type(exc).__name__}"])
        sheets = [
            [list(r) for r in ws.iter_rows(max_row=HEADER_SCAN_ROWS, values_only=True)]
            for ws in wb.worksheets
        ]
        wb.close()
        return _inspect_sheet(sheets, "XLSX(zip) 통합 문서", xlsx=True)
    try:
        text = path.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError:
        text = None
    if text is not None:
        rows = list(csv.reader(io.StringIO(text)))
        return _inspect_sheet([rows], "UTF-8 글자 파일(CSV로 읽음)", xlsx=False)
    return _plain("unknown", [f"알 수 없는 시작 바이트 {head!r}"])


def _plain(doc_type: DocType, reasons: list[str], pages: int | None = None) -> Inspection:
    """표를 코드로 세지 않는 판별 결과 (스캔 · 시트 · 알 수 없음)."""
    return Inspection(
        doc_type=doc_type,
        pages=pages,
        table_pages=[],
        page_groups=[],
        table_rows=None,
        reasons=reasons,
    )
