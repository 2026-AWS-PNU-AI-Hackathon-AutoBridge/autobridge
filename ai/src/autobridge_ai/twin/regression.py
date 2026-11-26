"""정기 시험 — EventBridge Scheduler → Step Functions(entry=regression) → handlers.twintest · regression.

등록된 프로파일(autobridge_registry의 최신 버전)마다 시나리오 시험과 고장 5종을 돌려 RegressionRun 한 줄을
autobridge_regression(D2)에 쓴다 (docs/ai/features/twin-test.md 6-6절).
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable, Iterable
from datetime import UTC, datetime
from typing import Any

from autobridge_ai.settings import get_settings
from autobridge_ai.store.results import put_regression_run, table
from autobridge_ai.store.s3 import s3_client
from autobridge_ai.twin.faults import run_fault_matrix
from autobridge_ai.twin.run_twin_test import run_twin_test

log = logging.getLogger(__name__)

ProfileRef = tuple[str, int, dict[str, Any]]  # (profileId, version, ProfileDoc)


def registered_profiles(registry=None, s3=None, bucket: str | None = None) -> list[ProfileRef]:
    """autobridge_registry를 훑어 프로파일마다 가장 높은 version의 s3Key를 읽는다."""
    registry = registry or table("registry")
    items, kwargs = [], {}
    while True:
        page = registry.scan(**kwargs)
        items += page["Items"]
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    latest: dict[str, dict] = {}
    for item in items:
        if int(item["version"]) > int(latest.get(item["profileId"], {"version": -1})["version"]):
            latest[item["profileId"]] = item
    s3, bucket = s3 or s3_client(), bucket or get_settings().bucket
    out = []
    for pid, item in sorted(latest.items()):
        body = s3.get_object(Bucket=bucket, Key=item["s3Key"])["Body"].read()
        out.append((pid, int(item["version"]), json.loads(body)))
    return out


def check_profile(profile: dict[str, Any]) -> dict[str, Any]:
    """한 프로파일: 시나리오 시험 모두 통과 + 고장 5종 모두 탐지면 ok. 핵심 값이 없으면 실패."""
    try:
        twin = run_twin_test(profile)
        detection = run_fault_matrix(profile)
    except (ValueError, KeyError) as exc:
        return {"ok": False, "error": str(exc)}
    ok = twin.ok and detection["caught"] == detection["total"]
    tests = {"passed": twin.passed, "total": len(twin.items)}
    return {"ok": ok, "tests": tests, "detection": {k: detection[k] for k in ("caught", "total")}}


def handle_regression(
    event: dict[str, Any],
    *,
    load_profiles: Callable[[], Iterable[ProfileRef]] = registered_profiles,
    tbl=None,
    now: datetime | None = None,
    deadline: float | None = None,
) -> dict[str, Any]:
    """입력 {entry: "regression", site?} → RegressionRun {ts, passRate, failed} + 프로파일별 결과.

    failed는 실패한 profileId 목록. 등록된 프로파일이 없으면 passRate 1.0 · failed []. deadline(monotonic
    시각)이 지나면 남은 프로파일은 시험하지 않고 skipped로 돌려준다 — 실패로 세지 않음(경보가 잘못 울리지 않게)."""
    if event.get("entry", "regression") != "regression":
        raise ValueError(f"entry가 regression이 아닙니다: {event.get('entry')!r}")
    site, now = event.get("site") or get_settings().site, now or datetime.now(UTC)
    profiles, skipped = [], []
    for pid, version, doc in load_profiles():
        if deadline is not None and time.monotonic() >= deadline:
            skipped.append(pid)
            continue
        profiles.append({"profileId": pid, "version": version, **check_profile(doc)})
    if skipped:
        log.warning("정기 시험 시간이 모자라 건너뜀", extra={"skipped": skipped})
    failed = [p["profileId"] for p in profiles if not p["ok"]]
    pass_rate = round(1 - len(failed) / len(profiles), 4) if profiles else 1.0
    ts = now.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    run = {"ts": ts, "passRate": pass_rate, "failed": failed}
    put_regression_run(site, run, tbl=tbl, now=now)
    log.info("정기 시험 끝", extra={"site": site, "passRate": pass_rate, "failed": failed})
    return {"site": site, **run, "profiles": profiles, "skipped": skipped}
