"""generate — 읽기 묶음 계획 · 프로파일 초안 (docs/ai/features/reading.md 6-8 · 6-9, 코드 100%).

읽기 묶음은 포인트 주소로 연속 칸을 묶고(최대 `max_read`칸), (fc, 지원 조건 `requires.model`)마다
따로 계산합니다(게이트웨이는 묶음의 fc를 그 안 포인트의 `source.fc`에서 읽음). 쓰기 전용은 묶음에 넣지 않고 `access=write` 포인트로 목록에만 남깁니다(
기본 차단 — 제어 승인 때 허용 목록 검사가 봄). 초안은 계약 생성 모델 ProfileDoc이고,
같은 자리에서 규칙 검사(validate_profile) 결과를 함께 돌려줍니다.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime

from autobridge_ai.contracts.internal_models import Defaults
from autobridge_ai.contracts.message_models import Connection1 as Connection  # ProfileDoc용
from autobridge_ai.contracts.message_models import Device, Point, ProfileDoc
from autobridge_ai.core.parse_pdf import TableRow
from autobridge_ai.core.validate import (
    MAX_READ,
    WRITE_FC,
    Issue,
    ManualFact,
    readable_format,
    validate_profile,
)

SCHEMA_VERSION = "1.0"
_SWAP = re.compile(r"\s(?:R/W|RW|RO|WO|R|W)\s+(O|X)(?:\s|$)")  # 근거 행의 '속성 SWAP' 칸
SWAP_CHECK = (
    "두 칸 순서(SWAP) 실제 설정 — wordOrder ABCD는 가정, 연결(RS-485 · 이더넷)마다 설정 칸을 확인: "
)

MODEL_CHECK = "지원 조건 — 아래 포인트는 {model} 모델에서만 읽음(requires.model). 장비 모델(명판 · 모델 식별 칸)을 확인: "


def swap_points(points: Iterable[Point]) -> list[str]:
    """읽을 2칸 이상 포인트 중 근거의 SWAP 칸이 O인 것 (SWAP X · 1칸은 순서 문제 없음)."""
    return [
        p.point_id
        for p in points
        if is_readable(p)
        and p.source.count > 1
        and (m := _SWAP.search(p.evidence.text))
        and m.group(1) == "O"
    ]


@dataclass(frozen=True)
class Block:
    fc: int
    start: int
    count: int
    model: str | None  # 지원 조건 (requires.model, 예: EX). None이면 모든 모델
    point_ids: tuple[str, ...]


def is_readable(p: Point) -> bool:
    """읽기 묶음 대상: 읽기 포인트이고, 근거의 형식 칸이 형식표에 있음 (`readable_format` — 표준화 · 검사와 같은 판정)."""
    return (
        p.access == "read"
        and p.source.fc not in WRITE_FC
        and readable_format(p.evidence.text, p.source.type, p.source.count)
    )


def required_model(p: Point) -> str | None:
    """지원 조건 (계약 `requires.model`). 없으면 None = 모든 모델."""
    return p.requires.model if p.requires else None


def plan_blocks(points: Iterable[Point], max_read: int = MAX_READ) -> list[Block]:
    """(fc, 지원 조건)마다 주소 순으로 이어진 칸을 묶음. 끊기거나 max_read를 넘으면 새 묶음."""
    if not 0 < max_read <= MAX_READ:
        raise ValueError(f"max_read는 1~{MAX_READ}입니다: {max_read}")
    groups: dict[tuple[int, str], list[Point]] = {}
    for p in points:
        if is_readable(p):
            if p.source.count > max_read:
                raise ValueError(f"{p.point_id}: {p.source.count}칸이 max_read {max_read}보다 큼")
            groups.setdefault((p.source.fc, required_model(p) or ""), []).append(p)
    blocks: list[Block] = []
    for (fc, model), ps in sorted(groups.items()):
        start, end, ids = -1, -1, []
        for p in sorted(ps, key=lambda p: (p.source.address, p.source.count)):
            a, b = p.source.address, p.source.address + p.source.count
            if ids and a <= end and max(end, b) - start <= max_read:
                end = max(end, b)
                ids.append(p.point_id)
                continue
            if ids:
                blocks.append(Block(fc, start, end - start, model or None, tuple(ids)))
            start, end, ids = a, b, [p.point_id]
        if ids:
            blocks.append(Block(fc, start, end - start, model or None, tuple(ids)))
    return sorted(blocks, key=lambda b: (b.fc, b.start, b.model or ""))


def read_blocks(points: Iterable[Point], max_read: int = MAX_READ) -> list[list[int]]:
    """ProfileDoc.readBlocks — [시작 주소, 칸 수] 목록."""
    return [[b.start, b.count] for b in plan_blocks(points, max_read)]


@dataclass(frozen=True)
class Draft:
    profile: ProfileDoc
    issues: list[Issue]  # validate_profile 결과 (error가 있으면 수리 · 사람 확인)


def generate_profile(
    points: Sequence[Point],
    *,
    profile_id: str,
    source_doc_hash: str,
    device: Device,
    connection: Connection,
    pages: Mapping[int, str] | None,
    defaults: Defaults | None = None,
    facts: Iterable[ManualFact] = (),
    site_checks: Sequence[str] = (),
    version: int = 1,
    created_by: str = "ai",
    created_at: datetime | None = None,
    max_read: int = MAX_READ,
    cells: Sequence[TableRow] = (),
) -> Draft:
    """Point 목록 → 프로파일 초안 + 규칙 검사. 포인트는 모두 남기고(쓰기 명령 포함) 읽기 묶음은 읽을 포인트로만.
    비어 있는 RTU 속도 · 패리티는 매뉴얼 기본값으로."""
    conn = connection
    if defaults is not None and "rtu" in connection.transport:
        conn = connection.model_copy(
            update={
                "baud": connection.baud if connection.baud is not None else defaults.baud,
                "parity": connection.parity if connection.parity is not None else defaults.parity,
            }
        )
    checks = list(site_checks)
    if (swapped := swap_points(points)) and not any("SWAP" in c for c in checks):
        checks.append(f"{SWAP_CHECK}{len(swapped)}개 포인트 ({', '.join(swapped[:3])} …)")
    by_model: dict[str, list[str]] = {}
    for p in points:
        if (model := required_model(p)) is not None:
            by_model.setdefault(model, []).append(p.point_id)
    # 모델 전용 칸은 포인트마다가 아니라 장비 한 번 확인
    for model, ids in sorted(by_model.items()):
        if not any(f"{model} 모델" in c for c in checks):
            head = MODEL_CHECK.format(model=model)
            checks.append(f"{head}{len(ids)}개 포인트 ({', '.join(ids[:3])} …)")
    doc = ProfileDoc(
        schemaVersion=SCHEMA_VERSION,
        profileId=profile_id,
        version=version,
        sourceDocHash=source_doc_hash,
        device=device,
        connection=conn,
        readBlocks=read_blocks(points, max_read),
        points=list(points),
        siteChecks=checks,
        createdBy=created_by,
        createdAt=created_at or datetime.now(UTC),
    )
    return Draft(doc, validate_profile(doc, pages, facts, max_read=max_read, cells=cells))
