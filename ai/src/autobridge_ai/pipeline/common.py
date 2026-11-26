"""단계 공용 — 입력 해석(`Event`), 핸들러 데코레이터(`step`), 작업 상태 기록, extract.json 읽고 쓰기."""

from __future__ import annotations

import functools
import logging
import tempfile
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from botocore.exceptions import ClientError

from autobridge_ai.contracts.message_models import StepOutput
from autobridge_ai.logs import configure_logging
from autobridge_ai.settings import get_models, get_settings
from autobridge_ai.store import s3
from autobridge_ai.store.codec import iso_ms
from autobridge_ai.store.dynamodb import get_job, jobs_table, update_job

log = logging.getLogger(__name__)

RepairFn = Callable[[dict[str, Any]], dict[str, Any]]
Handler = Callable[..., dict[str, Any]]


@dataclass(frozen=True)
class Event:
    """단계 입력: 계약 PipelineInput 칸에 앞 단계 StepOutput을 덮은 dict."""

    job_id: str
    attempt: int
    passed: bool
    # FaultRequest.type (word_swap · address_shift · scale · giga_missing · type_mismatch)
    fault: str | None
    dry_run: bool
    raw: dict[str, Any]

    @classmethod
    def parse(cls, event: dict[str, Any]) -> Event:
        """계약 PipelineInput의 fault는 FaultRequest 객체({type, …}) 또는 null이다. 글자는 거절한다."""
        fault = event.get("fault")
        if fault is not None and not (
            isinstance(fault, dict) and isinstance(fault.get("type"), str)
        ):
            raise ValueError(f"fault는 {{type, …}} 객체 또는 null이어야 합니다: {fault!r}")
        return cls(
            job_id=event["jobId"],
            attempt=int(event.get("attempt") or 0),
            passed=bool(event.get("passed")),
            fault=fault["type"] if fault else None,
            dry_run=bool(event.get("dryRun")),
            raw=event,
        )

    @property
    def is_regression(self) -> bool:
        """정기 시험(EventBridge Scheduler, entry=regression)이면 참이다. 이때는 기록할 작업이 없다."""
        return self.raw.get("entry") == "regression"

    def out(
        self, *, passed: bool | None = None, attempt: int | None = None, ok: bool = True
    ) -> dict[str, Any]:
        """StepOutput (계약 칸 그대로)."""
        p = self.passed if passed is None else passed
        a = self.attempt if attempt is None else attempt
        return StepOutput(jobId=self.job_id, ok=ok, passed=p, attempt=a).model_dump(by_alias=True)


def clock(job: dict[str, Any], step_name: str) -> dict[str, Any]:
    """단계 기록 칸: step, updatedAt(Spring이 900초 멈춤을 검사하는 기준), elapsedS."""
    now = datetime.now(UTC)
    created = job.get("createdAt")
    start = datetime.fromisoformat(created.replace("Z", "+00:00")) if created else now
    return {
        "step": step_name,
        "updatedAt": iso_ms(now),
        "elapsedS": max((now - start).total_seconds(), 0.0),
    }


def begin(ev: Event, step_name: str, **attrs: Any) -> dict[str, Any]:
    """작업을 읽고 단계 시작을 기록한다.

    상태 전이표에 따라 queued 작업은 첫 단계에서 running이 되고, running 작업은 Repair에서 repairing이 된다.
    돌려주는 작업 dict에는 바뀐 status가 반영돼 있다."""
    job = get_job(ev.job_id)
    if job is None:
        raise LookupError(f"작업이 없습니다: {ev.job_id}")
    status = {"queued": ("queued", "running")}.get(job["status"])
    if step_name == "repair" and job["status"] == "running":
        status = ("running", "repairing")
    update_job(ev.job_id, clock(job, step_name) | attrs, status=status)
    return job | ({"status": status[1]} if status else {})


def dry_run(ev: Event) -> dict[str, Any]:
    """dryRun: 설정 · 모델 설정 · 테이블 · 버킷을 읽기만 한다 (쓰기 · Bedrock · Textract 없음)."""
    settings = get_settings()
    get_models()
    jobs_table(settings).get_item(Key={"jobId": ev.job_id})
    s3.s3_client(settings).head_bucket(Bucket=settings.bucket)
    return ev.out(passed=True)


def step(fn: Handler) -> Handler:
    """단계 함수 `(ev, *, context, **deps)`를 Lambda 핸들러 `(event, context)`로 만든다.

    dryRun이면 단계를 건너뛰고 읽기 확인만 한다. 끝나면 걸린 시간을 한 줄 남긴다. deps(bedrock · repair)는
    로컬 실행기와 시험이 넣는 가짜다."""

    @functools.wraps(fn)
    def handler(event: dict[str, Any], context: Any = None, **deps: Any) -> dict[str, Any]:
        configure_logging()
        ev = Event.parse(event)
        if ev.dry_run:
            return dry_run(ev)
        started = time.monotonic()
        try:
            return fn(ev, context=context, **deps)
        finally:
            log.info(
                "단계 끝",
                extra={
                    "step": fn.__name__,
                    "jobId": ev.job_id,
                    "attempt": ev.attempt,
                    "durationMs": int((time.monotonic() - started) * 1000),
                },
            )

    return handler


@contextmanager
def source_file(extract: dict[str, Any]) -> Iterator[Path]:
    """올린 원본을 /tmp에 내려받는다 (메모리에 통째로 올리지 않음)."""
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / Path(extract["sourceKey"]).name
        try:
            s3.download(extract["sourceKey"], path)
        except ClientError as exc:
            if error_code(exc) not in ("404", "NoSuchKey"):
                raise
            raise FileNotFoundError(f"올린 원본이 없습니다: {extract['sourceKey']}") from exc
        yield path


def error_code(exc: ClientError) -> str:
    return exc.response.get("Error", {}).get("Code", "")


def remaining_s(context: Any) -> float:
    """Lambda 남은 시간(초). 로컬 실행기 · 시험처럼 context가 없으면 제한이 없다."""
    remaining = getattr(context, "get_remaining_time_in_millis", None)
    return remaining() / 1000 if remaining else float("inf")


def extract_key(job_id: str) -> str:
    return s3.job_key(job_id, "extract.json")


def load_extract(job_id: str) -> dict[str, Any]:
    """읽기 결과 `jobs/{jobId}/extract.json`. inspect가 만들고 parse · standardize · validate가 더한다."""
    return s3.get_json(extract_key(job_id))


def save_extract(job_id: str, extract: dict[str, Any]) -> None:
    s3.put_json(extract_key(job_id), extract)


def maybe_extract(ev: Event) -> dict[str, Any] | None:
    """읽기 결과가 없으면 None이다. 고장 시험(entry=twin_test) 작업은 초안만 있다."""
    try:
        return load_extract(ev.job_id)
    except ClientError as exc:
        if error_code(exc) != "NoSuchKey":
            raise
        return None
