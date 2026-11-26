"""Standardize — 표 줄을 표준 사전 포인트로 매핑하고(Sonnet) autobridge_job_points를 만든다."""

from __future__ import annotations

import logging
from typing import Any

from autobridge_ai.core.identity import identify_device
from autobridge_ai.core.inspect import UnreadableDocumentError
from autobridge_ai.core.notation import document_word_order
from autobridge_ai.core.numbering import document_numbering
from autobridge_ai.core.parse_excel import sheet_texts
from autobridge_ai.core.parse_pdf import RowCheck, TableRow
from autobridge_ai.core.standardize import standardize as map_to_standard
from autobridge_ai.pipeline.common import (
    Event,
    begin,
    load_extract,
    save_extract,
    source_file,
    step,
)
from autobridge_ai.pipeline.metering import metered
from autobridge_ai.pipeline.steps.parse import read_groups
from autobridge_ai.store.dynamodb import put_job_points

log = logging.getLogger(__name__)


@step
def standardize(ev: Event, *, bedrock: Any = None, context: Any = None, **_: Any) -> dict[str, Any]:
    """표준 사전 매핑 → autobridge_job_points.

    ParsePages가 시간 안에 다 읽지 못한 묶음이 있으면 먼저 이어 읽는다. 작업 요청에 제조사 · 모델이 없으면
    매뉴얼에서 찾는다. Bedrock 호출은 모두 `metered`로 감싸 작업 토큰 · 비용에 더하고 상한을 건다."""
    job = begin(ev, "standardize")
    if not read_groups(ev, bedrock, context):
        raise RuntimeError(
            "표 읽기가 단계 제한 시간 안에 끝나지 않았습니다 — 문서를 나눠 올려 주세요"
        )
    extract = load_extract(ev.job_id)
    pdf = extract["inspection"]["docType"] == "text_pdf"
    row_type = RowCheck if pdf else TableRow
    rows = [row_type.model_validate(r) for r in extract["parse"]["rows"]]
    texts = page_texts(extract)
    numbering = document_numbering(texts)  # 번호 · 주소 한쪽만 있는 표의 문서 규칙
    order = document_word_order(texts)  # 2워드 값의 워드 순서 문장
    with metered(ev, bedrock, "표준 매핑", step="standardize") as m:
        got = map_to_standard(
            rows,
            requested=job.get("wanted") or (),
            client=m,
            numbering=numbering,
            word_order=order,
        )
        m.note = f"포인트 {len(got.points)}"
    if not any(p.kind != "unclassified" for p in got.points):
        # 프로토콜 설명서 · 설정 표만 있는 문서
        raise UnreadableDocumentError(
            f"표 줄 {len(rows)}개에서 표준 측정값(전압 · 전류 · 전력 · 전력량 …)을 하나도 찾지 못했습니다. "
            "측정값 레지스터 맵(PDF · Excel)을 올려 주세요."
        )
    if numbering and got.inferred:
        extract["numbering"] = numbering.__dict__ | {"rows": got.inferred}
    extract["wordOrder"] = order.__dict__ if order else None
    put_job_points(
        ev.job_id,
        got.points,
        reads=got.reads,
        doc_key=extract["docKey"] if pdf else None,
        sheets=None if pdf else sheet_names(extract["parse"]),  # Excel 근거 위치 (시트 이름)
    )
    extract["points"] = [p.model_dump(by_alias=True, mode="json") for p in got.points]
    if not known_device(
        job
    ):  # 작업 요청에 제조사 · 모델이 없으면 매뉴얼에서 읽는다 (근거 쪽과 함께)
        extract["identity"] = _identify(ev, extract, bedrock)
    save_extract(ev.job_id, extract)
    return ev.out()


def sheet_names(parsed: dict[str, Any]) -> dict[int, str]:
    """Excel 읽기 결과의 시트 번호 → 이름. 예전 결과는 sheets가 없어 대표 시트 하나만 안다."""
    if sheets := parsed.get("sheets"):
        return {int(n): name for n, name in sheets.items()}
    pages: set[int] = {r["page"] for r in parsed.get("rows", [])}
    sheet: str = parsed["sheet"]
    return dict.fromkeys(pages, sheet) if len(pages) == 1 else {}


def known_device(job: dict[str, Any]) -> bool:
    dev = job.get("device") or {}
    return bool((dev.get("vendor") or "").strip() and (dev.get("model") or "").strip())


def page_texts(extract: dict[str, Any]) -> dict[int, str]:
    """쪽 글자(PDF) 또는 시트 글자(Excel, 시트 번호 → 앞쪽 줄들)."""
    if extract["inspection"]["docType"] == "text_pdf":
        return {int(n): t for n, t in extract["pages"].items()}
    with source_file(extract) as path:
        return sheet_texts(path)


def _identify(ev: Event, extract: dict[str, Any], bedrock: Any) -> dict[str, Any] | None:
    """매뉴얼 쪽 글자(PDF) · 시트 글자(Excel)에서 제조사 · 모델을 찾는다(core/identity).

    제조사 · 모델은 선택 칸이라 못 찾거나 실패해도 연동은 계속한다. 이때 None을 돌려주고 로그를 남긴다."""
    pages = page_texts(extract)
    try:
        with metered(ev, bedrock, "제조사 · 모델 찾기") as m:
            found = identify_device(pages, client=m)
            m.note = (
                f"{found.vendor} / {found.model} ({found.page}쪽, {found.method})"
                if found
                else "매뉴얼에서 찾지 못함 — 빈 값으로 둠"
            )
    except Exception:  # 오류 줄은 metered가 작업 기록에 남긴다
        log.exception("제조사 · 모델을 찾지 못함 jobId=%s", ev.job_id)
        return None
    return None if found is None else found.__dict__
