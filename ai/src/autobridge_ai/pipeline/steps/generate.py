"""Generate — 프로파일 초안과 읽기 묶음을 S3 `jobs/{jobId}/profile.draft.json`에 쓰고 draftKey를 남긴다."""

from __future__ import annotations

from typing import Any

from autobridge_ai.pipeline.common import Event, begin, maybe_extract, step
from autobridge_ai.pipeline.draft import build_profile
from autobridge_ai.store import s3
from autobridge_ai.store.dynamodb import update_job


@step
def generate(ev: Event, **_: Any) -> dict[str, Any]:
    """프로파일 초안 · 읽기 묶음 → S3 profile.draft.json, 작업 draftKey."""
    job = begin(ev, "generate")
    doc = build_profile(ev, job, maybe_extract(ev))
    key = s3.put_json(
        s3.job_key(ev.job_id, "profile.draft.json"), doc.model_dump(by_alias=True, mode="json")
    )
    update_job(ev.job_id, {"draftKey": key})
    return ev.out()
