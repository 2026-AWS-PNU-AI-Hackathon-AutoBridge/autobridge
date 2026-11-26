"""Validate — 초안에 규칙 검사(코드)를 돌려 문서 모순을 conflicts로 남기고, 걸린 포인트를 확인 필요로 바꾼다."""

from __future__ import annotations

import re
from typing import Any

from autobridge_ai.core.validate import validate_profile
from autobridge_ai.pipeline.common import Event, begin, maybe_extract, save_extract, step
from autobridge_ai.pipeline.draft import build_profile, table_cells
from autobridge_ai.store import s3
from autobridge_ai.store.dynamodb import put_job_points, update_job

_PAGE = re.compile(r"(\d+)쪽")


@step
def validate(ev: Event, **_: Any) -> dict[str, Any]:
    """규칙 검사 → conflicts(문서 모순). 걸린 포인트는 confidence=review가 된다.

    바뀐 확신도는 autobridge_job_points와, 다음 단계(Generate)가 읽는 곳(수리 뒤면 수리 초안, 아니면
    extract.json)에 함께 쓴다."""
    job = begin(ev, "validate")
    extract = maybe_extract(ev)
    doc = build_profile(ev, job, extract)
    pages = {int(n): t for n, t in (extract or {}).get("pages", {}).items()}
    issues = validate_profile(doc, pages, cells=table_cells(extract))
    flagged = {i.point_id for i in issues if i.point_id}
    changed = [
        p.model_copy(update={"confidence": "review"})
        for p in doc.points
        if p.point_id in flagged and p.confidence != "review"
    ]
    put_job_points(ev.job_id, changed)
    ids = {p.point_id for p in changed}
    if changed and ev.attempt and job.get("draftKey"):
        points = [
            p.model_copy(update={"confidence": "review"}) if p.point_id in ids else p
            for p in doc.points
        ]
        s3.put_json(
            job["draftKey"],
            doc.model_copy(update={"points": points}).model_dump(by_alias=True, mode="json"),
        )
    elif extract is not None and "points" in extract and changed:
        for p in extract["points"]:
            p["confidence"] = "review" if p["pointId"] in ids else p["confidence"]
        save_extract(ev.job_id, extract)
    conflicts = [
        {"text": i.message, "pages": [int(n) for n in _PAGE.findall(i.message)]}
        for i in issues
        if i.code == "CONTRADICTION"
    ]
    update_job(ev.job_id, {"conflicts": conflicts})
    return ev.out()
