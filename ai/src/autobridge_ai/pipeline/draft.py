"""프로파일 초안 — Validate와 Generate가 같은 방법으로 초안(ProfileDoc)을 만든다.

처음에는 extract.json의 Point로 만들고, 수리 뒤(attempt > 0)에는 수리 Agent가 고친 초안을 그대로 쓰되 읽기
묶음만 다시 계산한다.
"""

from __future__ import annotations

from typing import Any

from autobridge_ai.contracts.message_models import Connection1 as Connection  # ProfileDoc용
from autobridge_ai.contracts.message_models import Device, Point, ProfileDoc
from autobridge_ai.core.generate import generate_profile, read_blocks, swap_points
from autobridge_ai.core.identity import Identity
from autobridge_ai.core.names import display_model, display_vendor
from autobridge_ai.core.notation import WordOrder
from autobridge_ai.core.numbering import Numbering
from autobridge_ai.core.parse_pdf import TableRow
from autobridge_ai.pipeline.common import Event
from autobridge_ai.store import s3

NUMBERING_FIELDS = ("fc", "one_based", "page", "text", "assumed", "one_based_assumed")


def profile_device(job: dict[str, Any], extract: dict[str, Any] | None) -> tuple[Device, list[str]]:
    """프로파일 device와 현장 확인 항목.

    작업 요청(A4)의 제조사 · 모델을 먼저 쓰고, 비었으면 매뉴얼에서 읽은 값을 쓴다. 매뉴얼 값을 썼으면 그 근거를
    현장 확인 항목으로 남긴다. 번호 체계 · 워드 순서를 문서 규칙으로 정했으면 그것도 확인 항목이 된다."""
    dev = job.get("device") or {}
    vendor, model = (dev.get("vendor") or "").strip(), (dev.get("model") or "").strip()
    extract = extract or {}
    checks: list[str] = []
    if not (vendor and model) and (found := extract.get("identity")):
        ident = Identity(**found)
        vendor, model = vendor or ident.vendor, model or ident.model
        checks.append(ident.site_check())
    if rule := extract.get("numbering"):
        checks.append(Numbering(**{k: rule[k] for k in NUMBERING_FIELDS if k in rule}).site_check())
    if check := word_order_check(extract):
        checks.append(check)
    device = Device(
        vendor=display_vendor(vendor),  # 어디서 왔든 같은 표시 이름 (core/names)
        model=display_model(model),
        kind=dev.get("kind", "elec_meter"),
        docVersion=dev.get("docVersion", ""),
    )
    return device, checks


def word_order_check(extract: dict[str, Any]) -> str | None:
    """2워드 이상 포인트의 워드 순서 현장 확인 항목.

    문서 문장으로 순서를 정했으면 그 근거를, 없으면 ABCD 가정을 적는다. SWAP 열이 있는 표(줄마다 순서를
    적음)는 generate의 SWAP 확인 항목이 대신하므로 None이다."""
    points = [Point.model_validate(p) for p in extract.get("points") or []]
    if not any(p.source.count > 1 for p in points) or swap_points(points):
        return None
    if rule := extract.get("wordOrder"):
        order = WordOrder(**rule)
        return (
            f"워드 순서 — 매뉴얼 {order.page}쪽 「{order.text[:80]}」에서 {order.order}로 정함. "
            "실제 장비 응답으로 확인"
        )
    return "워드 순서 — 매뉴얼에 문장이 없어 ABCD(상위 워드 먼저)로 가정함. 실제 장비 응답으로 반드시 확인"


def build_profile(ev: Event, job: dict[str, Any], extract: dict[str, Any] | None) -> ProfileDoc:
    """수리 뒤면 고친 초안에 읽기 묶음만 다시 계산하고, 아니면 extract의 Point로 초안을 만든다."""
    if ev.attempt and job.get("draftKey"):
        doc = ProfileDoc.model_validate(s3.get_json(job["draftKey"]))
        return doc.model_copy(update={"read_blocks": read_blocks(doc.points)})
    if extract is None:  # full 입력은 inspect가 extract.json을 만든다
        raise ValueError("읽기 결과(extract.json)도 수리한 초안도 없습니다")
    device, checks = profile_device(job, extract)
    return generate_profile(
        [Point.model_validate(p) for p in extract["points"]],
        profile_id=f"prof_{ev.job_id}",
        source_doc_hash=extract["docHash"],
        device=device,
        connection=Connection.model_validate(job["connection"]),
        pages={int(n): t for n, t in extract["pages"].items()},
        site_checks=checks,
        cells=table_cells(extract),
    ).profile


def table_cells(extract: dict[str, Any] | None) -> list[TableRow]:
    """Excel 문서의 표 줄 (규칙 검사가 셀 원문과 대조). PDF · 읽기 결과 없음이면 빈 목록."""
    if not extract or extract["inspection"]["docType"] != "excel":
        return []
    return [TableRow.model_validate(r) for r in extract["parse"]["rows"]]
