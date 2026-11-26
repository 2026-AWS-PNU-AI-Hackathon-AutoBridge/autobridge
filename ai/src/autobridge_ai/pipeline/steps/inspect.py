"""Inspect — 문서 종류와 쪽 묶음을 코드로 정하고, 쪽 그림 · 글자를 올린다."""

from __future__ import annotations

import hashlib
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any

from autobridge_ai.core.inspect import UnreadableDocumentError, inspect_document, unreadable_reason
from autobridge_ai.core.parse_excel import sheet_texts
from autobridge_ai.core.parse_pdf import page_assets
from autobridge_ai.pipeline.common import Event, begin, save_extract, source_file, step
from autobridge_ai.pipeline.limits import MAX_PAGES, MAX_SOURCE_BYTES, SHEET_TEXT_ROWS
from autobridge_ai.store import s3
from autobridge_ai.store.dynamodb import update_job

# 읽는 문서 종류. 스캔 PDF(Textract) · BACnet 목록은 아직 읽지 않는다
READABLE = {"text_pdf": "pdf", "excel": "excel"}


@step
def inspect(ev: Event, **_: Any) -> dict[str, Any]:
    """문서 종류 · 쪽 묶음을 정해 extract.json을 만든다.

    PDF면 쪽 그림 · 글자를 `pages/`에 올리고, Excel이면 시트 글자를 `p{시트 번호}.txt`로 올린다(수리 · 운영
    Agent의 read_manual_page가 읽음). 읽을 수 없는 문서(스캔 · BACnet 목록만 · 레지스터 표 없음)는 안내 글과
    함께 실패한다."""
    job = begin(ev, "inspect")
    doc = job["doc"]
    ext = Path(doc.get("fileName") or "").suffix.lstrip(".").lower() or "pdf"
    extract: dict[str, Any] = {
        "docKey": doc["docKey"],
        "sourceKey": s3.source_key(doc["docKey"], ext),
    }
    with source_file(extract) as path:
        if path.stat().st_size > MAX_SOURCE_BYTES:
            raise ValueError(f"문서가 너무 큽니다 (최대 {MAX_SOURCE_BYTES // 2**20}MB)")
        found = inspect_document(path)
        if found.doc_type not in READABLE:
            raise UnreadableDocumentError(unreadable_reason(found))
        if (found.pages or 0) > MAX_PAGES:
            raise ValueError(f"문서가 너무 깁니다 ({found.pages}쪽, 최대 {MAX_PAGES}쪽)")
        extract["docHash"] = "sha256:" + _sha256(path)
        pages: dict[str, str] = {}
        if found.doc_type == "text_pdf":
            s3.put_pages(doc["docKey"], _keep_texts(page_assets(path), pages))
        else:
            s3.put_page_texts(doc["docKey"], sheet_texts(path, max_rows=SHEET_TEXT_ROWS))
    extract |= {"inspection": found.model_dump(by_alias=True), "pages": pages, "reads": {}}
    save_extract(ev.job_id, extract)
    zero = {
        "progress": {"done": 0, "total": len(found.page_groups) or 1},
        "tokens": {"input": 0, "output": 0},
        "costUsd": 0,
    }
    update_job(ev.job_id, zero)  # tokens · costUsd는 Bedrock 호출마다 식 안에서 더한다 (metering)
    return ev.out()


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _keep_texts(
    assets: Iterable[tuple[int, bytes, str]], texts: dict[str, str]
) -> Iterator[tuple[int, bytes, str]]:
    """쪽 그림은 올리고 바로 버리고 글자만 모은다. 긴 문서의 PNG를 모두 메모리에 두지 않게 한다."""
    for n, png, text in assets:
        texts[str(n)] = text
        yield n, png, text
