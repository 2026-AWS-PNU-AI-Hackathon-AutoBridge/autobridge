"""Lambda `autobridge-alert` (steps 이미지) — 경보 → autobridge_notifications · 운영 Agent 진단 (docs/ai/features/ops-agent.md 2절).

입력은 두 가지다.
- Telemetry 그대로: IoT 규칙(경보 비트 · 값 범위 벗어남)이 부른다.
- SNS 레코드 `{"Records": [{"Sns": {"Message": …}}]}`: CloudWatch 경보(→ SNS autobridge-alerts). 경보에 설비
  차원(deviceId)이 있으면 그 설비의 알림 · 진단을 만들고, 없으면(파이프라인 실패 등) 운영 알림 한 건만 남긴다.
그 밖의 이벤트(Budgets 글 알림 등)는 경고 로그만 남기고 성공으로 끝낸다.

같은 설비 · 같은 경보는 10분 칸마다 알림 1건 · 진단 요청 1번이다. 근거 있는 코드 진단을 먼저 쓰고, 운영 Agent
진단은 그 뒤 새 항목으로 남는다.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import logging
import math
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import ValidationError

from autobridge_ai.agents.tools.ops_tools import (
    STATUS_REGISTER,
    advice,
    decode_alarms,
    flag_evidence,
    iso,
    write_diagnosis,
)
from autobridge_ai.contracts.message_models import Telemetry
from autobridge_ai.control import FIELDS
from autobridge_ai.logs import configure_logging
from autobridge_ai.runtime.client import RUNTIME_WAIT_S, invoke_runtime
from autobridge_ai.store.ops import DuplicateError, OpsStore, iso_us, span, ulid
from autobridge_ai.twin.adapter import evaluate

log = logging.getLogger(__name__)

BUCKET_S = 600  # 같은 경보 알림 · 진단은 10분에 1번
# 끝 기록 없는 Agent 요청이 이 시간 안이면 진행 중으로 본다 — Runtime 대기 상한보다 조금 길게
LEASE_S = RUNTIME_WAIT_S + 10
MAX_AGENT_TRIES = 3  # 경보 하나에 Agent 요청은 3번까지 (Lambda 처음 + 비동기 재시도 2번)
LAMBDA_MARGIN_S = 20  # Runtime 응답 뒤 기록을 쓸 시간 — Lambda 제한 시간 전에 기다림을 끊음
LABELS = {"pf": "역률", "freq": "주파수", "thd": "고조파"}
# CloudWatch 지표 이름 → 경보 칸 (AutoBridge/Meter)
METRIC_KEYS = {"pf": "pf", "freq": "freq", "freqHz": "freq", "thd": "thd"}


def _active(t: dict) -> list[str]:
    keys = [k for k in LABELS if t["alarms"][k]]
    return keys + (["out_of_range"] if t["status"] == "out_of_range" else [])


def bucket_start(t: dict) -> int:
    return t["tsMs"] // 1000 // BUCKET_S * BUCKET_S


def _shown(value: object, digits: int) -> str:
    """알림 글의 측정값 — float32로 읽은 값(0.949999988…)을 자릿수로 반올림해 보인다."""
    if isinstance(value, int | float) and not isinstance(value, bool):
        return f"{round(value, digits):g}"
    return str(value)


def notification(t: dict, keys: list[str], name: str, site: str, body: str | None = None) -> dict:
    """알림 1건 — sk = 실제 알림 시각#id. id가 설비 · 경보 · 10분 칸으로 정해져 같은 칸의 알림을 찾을 수 있음."""
    seed = hashlib.sha256(f"{t['deviceId']}|{','.join(keys)}|{bucket_start(t)}".encode()).digest()
    # ULID — 칸 시작 시각 + 설비 · 경보에서 정함
    ntf_id = f"ntf_{ulid(bucket_start(t) * 1000, seed)}"
    if body is None:
        texts = {
            "pf": f"역률 {_shown(t.get('pf'), 3)}",
            "freq": f"주파수 {_shown(t.get('freqHz'), 2)} Hz",
            "thd": "전압 고조파 5% 초과",
            "out_of_range": "값이 범위를 벗어남",
        }
        body = " · ".join(texts[k] for k in keys)
    titles = [f"{LABELS[k]} 경보" for k in keys if k in LABELS] or ["값 범위 벗어남"]
    return {
        "site": site,
        "sk": f"{t['ts']}#{ntf_id}",
        "notificationId": ntf_id,
        "ts": t["ts"],
        "type": "alarm",
        "deviceId": t["deviceId"],
        "jobId": None,
        "title": f"{name} · {' · '.join(titles)}",
        "body": body,
        "linkScreen": "control",
    }


def find_notification(store: OpsStore, t: dict, ntf: dict) -> dict | None:
    """같은 10분 칸의 같은 알림(id) — 칸 앞뒤 1초를 더 넓혀 sk 범위로 찾음 (강한 일관성)."""
    start = datetime.fromtimestamp(bucket_start(t), UTC)
    lo, hi = (iso(start + timedelta(seconds=s)) for s in (-1, BUCKET_S + 1))
    items = store.between("notifications", ("site", ntf["site"]), "sk", lo, hi)
    return next((n for n in items if n["notificationId"] == ntf["notificationId"]), None)


class AgentRetryError(RuntimeError):
    """Lambda를 실패로 끝내 같은 이벤트로 비동기 재시도(기본 1분 · 2분 뒤)를 받음 — Agent 실패 · 진행 중."""


def agent_state(store: OpsStore, ntf_id: str, now: datetime) -> tuple[str, int]:
    """이 경보의 Agent 요청 상태 — autobridge_traces(jobId = 알림 id)의 a{k}#0001(요청) · a{k}#0002(끝).
    done: 끝 기록 pass(진단 저장) / busy: 끝 기록 없는 요청이 LEASE_S 안 / spent: MAX_AGENT_TRIES 다 씀 /
    free: 다음 요청 k를 맡을 수 있음 (끝 기록 없이 LEASE_S가 지난 요청은 멈춘 것으로 봄)."""
    rows = [
        i
        for i in store.between("traces", ("jobId", ntf_id), "sk", "a1", "b")
        if i["tool"] == "ops_agent"
    ]
    asked = {i["sk"][:-5]: i for i in rows if i["seq"] == 1}
    ended = {i["sk"][:-5]: i for i in rows if i["seq"] == 2}
    if any(i["result"] == "pass" for i in ended.values()):
        return "done", 0
    lease = timedelta(seconds=LEASE_S)
    if any(
        a not in ended and now - datetime.fromisoformat(i["summary"]) < lease
        for a, i in asked.items()
    ):
        return "busy", 0
    return ("spent", 0) if len(asked) >= MAX_AGENT_TRIES else ("free", len(asked) + 1)


def claim_agent(store: OpsStore, ntf_id: str, k: int, now: datetime) -> bool:
    """요청 k를 맡음 — a{k}#0001 조건 PutItem (같은 이벤트가 동시에 두 번이면 하나만 이김)."""
    item = {"jobId": ntf_id, "sk": f"a{k}#0001"} | span(1, "ops_agent", "ai", iso_us(now), None)
    try:
        store.create("traces", item, now_s=int(now.timestamp()))
    except DuplicateError:
        return False
    return True


def end_agent(store: OpsStore, ntf_id: str, k: int, now: datetime, summary: str) -> None:
    """요청 k의 끝 기록(fail) — 다음 재시도가 LEASE_S를 기다리지 않고 바로 맡음. Agent가 진단과 함께 pass를
    이미 썼으면 그대로 둠."""
    item = {"jobId": ntf_id, "sk": f"a{k}#0002"} | span(2, "ops_agent", "ai", summary[:200], "fail")
    with contextlib.suppress(DuplicateError):
        store.create("traces", item, now_s=int(now.timestamp()))


def code_start(ntf: dict) -> datetime:
    """코드 진단 키를 찾기 시작하는 시각 — 알림 시각 + 알림 id에서 정한 마이크로초(같은 초의 다른 경보와 흩어짐).
    실제 키는 store.create_at이 빈 곳을 골라 처리 기록(a0#0001)에 남기고, 재시도는 그 기록을 다시 씀."""
    us = int.from_bytes(hashlib.sha256(ntf["notificationId"].encode()).digest()[:4], "big") % 10**6
    return datetime.fromisoformat(ntf["ts"]) + timedelta(microseconds=us)


def raw_value(point: dict, value: float) -> float | None:
    """Telemetry 값(변환 뒤) → 칸 값(raw). 계산식이 raw의 1차식일 때만 되돌리고, giga 같은 다른 칸이
    들어간 식(Giga 합산)이나 되돌릴 수 없는 식은 None (게이트웨이는 raw로 범위를 봄)."""
    expr = point["transform"]["expr"]
    try:
        b, a = evaluate(expr, raw=0.0), evaluate(expr, raw=1.0) - evaluate(expr, raw=0.0)
        linear = math.isclose(evaluate(expr, raw=1000.0), b + 1000 * a, rel_tol=1e-9, abs_tol=1e-9)
    except (ValueError, ZeroDivisionError):  # giga 등 raw 밖의 이름 · 0으로 나눔
        return None
    return (value - b) / a if linear and a else None


def out_of_range_points(t: dict, profile: dict | None) -> list[dict]:
    """status=out_of_range의 원인 포인트 — 게이트웨이(build_telemetry)와 같은 칸 · 같은 판정(raw가 range 밖).
    raw를 되돌릴 수 없거나 값이 0.0(읽기 실패 대체값일 수 있음)인 포인트는 원인으로 단정하지 않습니다.
    프로파일이 없으면 빈 목록."""
    points = {p["pointId"]: p for p in (profile or {}).get("points", [])}
    found = []
    for field, point_id in FIELDS.items():
        point = points.get(point_id)
        span = (point or {}).get("range") or []
        # 0.0은 실제로 읽은 0인지, 못 읽어 게이트웨이가 채운 0인지 알 수 없음 — 원인으로 단정하지 않음
        raw = raw_value(point, t[field]) if point and span and t[field] != 0.0 else None
        if raw is not None and not span[0] <= raw <= span[-1]:
            found.append(point)
    return found


def code_finding(t: dict, points: list[dict]) -> str:
    """Agent 없이 쓰는 진단 글 — 켠 비트의 뜻 · 범위를 벗어난 포인트 이름만 (계산 없음)."""
    on = decode_alarms(t["alarms"])
    parts = [f"{d['meaning']}({STATUS_REGISTER}번 {d['bit']}번 비트)" for d in on]
    text = f"장비가 {', '.join(parts)} 경보를 켰습니다." if parts else ""
    if points:
        names = ", ".join(f"{p['labelKo']}({p['pointId']})" for p in points)
        text = f"{text} 읽은 값이 프로파일 범위를 벗어났습니다: {names}.".strip()
    return f"{text} 운영 Agent 진단을 받지 못해 경보 비트 · 프로파일 범위만 확인했습니다."


def code_evidence(t: dict, points: list[dict]) -> list[dict]:
    """켠 비트의 Status Flag 표(8쪽) + 범위를 벗어난 포인트의 프로파일 근거(쪽 · 줄 · 원문)."""
    evidence = flag_evidence(t["alarms"])
    evidence += [{k: p["evidence"][k] for k in ("page", "row", "text")} for p in points]
    return evidence


def code_advice(t: dict, points: list[dict]) -> tuple[list[str], list[dict]]:
    """켠 비트별 원인 · 권고(ops_tools.advice) + 범위를 벗어난 포인트가 있으면 배선 · 배율 점검."""
    causes, recs = advice(t["alarms"])
    if points:
        names = ", ".join(p["labelKo"] for p in points)
        causes.append(
            f"{names} 값이 범위를 벗어남 — 배선 · CT 비율 · 프로파일 배율이 맞지 않을 수 있음"
        )
        recs.append(
            {
                "action": f"{names}의 배선 · 배율(CT · PT 비율) 확인",
                "reason": "읽은 값이 프로파일 범위를 벗어났습니다",
                "controlRequestId": None,
            }
        )
    return causes, recs


def _profile(store: OpsStore, device: dict, t: dict) -> dict | None:
    if t["status"] != "out_of_range" or not device.get("profileId"):
        return None
    try:
        return store.profile(device["profileId"], t["profileVersion"])
    except Exception:  # 프로파일을 못 읽으면 범위 근거 없음 — 근거 없는 진단은 쓰지 않음
        log.exception("프로파일을 읽지 못함: %s", device.get("profileId"))
        return None


def request_diagnosis(
    arn: str, payload: dict, region: str, timeout_s: int = RUNTIME_WAIT_S
) -> dict:
    """운영 Agent Runtime 호출 — http면 로컬 /invocations, 아니면 AgentCore invoke_agent_runtime.
    region은 호출 쪽 설정과 같다(설정의 리전으로 만든 클라이언트를 다시 씀)."""
    return invoke_runtime(arn, payload, timeout_s=timeout_s)


def handle(event: dict, store: OpsStore, now: datetime, *, wait_s: int = RUNTIME_WAIT_S) -> dict:
    """입력 모양으로 나눔: SNS 레코드 · Telemetry. 모르는 모양은 경고 로그만."""
    if isinstance(event.get("Records"), list):
        results = [_sns_record(r, store, now, wait_s) for r in event["Records"]]
        return {"records": results}
    try:
        t = Telemetry.model_validate(event).model_dump(by_alias=True, mode="json")
    except ValidationError as e:
        log.warning("Telemetry가 아닌 경보 이벤트 무시: %s", e.errors()[:3])
        return {"notified": False, "diagnosis": None}
    t["tsMs"] = int(event["tsMs"])
    keys = _active(t)
    if not keys:
        return {"notified": False, "diagnosis": None}
    return _process(store, now, t, keys, telemetry=t, wait_s=wait_s)


def _process(
    store: OpsStore,
    now: datetime,
    t: dict,
    keys: list[str],
    *,
    telemetry: dict | None,
    wait_s: int,
    body: str | None = None,
) -> dict:
    """알림 · 코드 진단 · 운영 Agent 진단. t는 알림의 기준(deviceId · ts · tsMs), telemetry는 코드 진단 근거."""
    device = store.device(t["deviceId"]) or {}
    ntf = notification(t, keys, device.get("name", t["deviceId"]), store.settings.site, body)
    # 알림과 처리 기록(traces a0#0000, jobId = 알림 id)을 한 트랜잭션으로 — 알림 id가 같은 칸이면 시각이
    # 달라도 두 번째부터는 처리 기록 조건에 걸려 알림을 새로 만들지 않음 (동시에 와도 하나만 이김)
    ntf_id, notified = ntf["notificationId"], True
    try:
        start = {"jobId": ntf_id, "sk": "a0#0000"} | span(0, "notify", "tool", ntf["title"], "pass")
        store.create_all([("notifications", ntf), ("traces", start)], now_s=int(now.timestamp()))
    except DuplicateError:  # 같은 칸의 알림이 이미 있음 — 진단만 이어서 확인
        notified = False
        ntf = find_notification(store, t, ntf) or ntf
    wrote = telemetry is not None and _code_diagnosis(store, now, ntf, device, telemetry)
    # Agent는 알림을 만든 이벤트(ts가 같음 — Lambda 재시도도 같은 이벤트)만 부름. 다른 메시지는 부르지 않음
    arn = store.settings.ops_runtime_arn
    if not arn or t["ts"] != ntf["ts"]:
        return {"notified": notified, "diagnosis": "code" if wrote else None}
    state, k = agent_state(store, ntf_id, now)
    if state == "busy":  # 앞 요청이 진행 중이거나 멈춤 — 성공으로 끝내면 재시도 기회를 잃음
        raise AgentRetryError(f"{ntf_id}: 앞 Agent 요청이 아직 끝나지 않음")
    if state != "free" or not claim_agent(store, ntf_id, k, now):  # done · spent · 동시 호출에 짐
        return {"notified": notified, "diagnosis": "code" if wrote else None}
    prompt = f"경보가 켜졌습니다: {', '.join(keys)}. 원인을 진단하고 근거 쪽을 붙여 report_diagnosis로 남겨 줘."
    payload = {
        "deviceId": t["deviceId"],
        "prompt": prompt,
        "alert": {"notificationId": ntf_id, "attempt": k},
    }
    try:  # Agent는 진단과 끝 기록 a{k}#0002(pass)를 한 트랜잭션으로 씀
        out = request_diagnosis(arn, payload, store.settings.aws_region, wait_s)
        reason = f"진단 없이 끝남: {out.get('stop')}"
    except Exception as e:  # Runtime 실패 — 코드 진단은 이미 남음
        log.exception("운영 Agent 진단 요청 실패", extra={"notificationId": ntf_id})
        out, reason = {}, f"요청 실패: {type(e).__name__}"
    if out.get("diagnosis"):
        return {"notified": notified, "diagnosis": "agent"}
    end_agent(store, ntf_id, k, now, reason)
    if k < MAX_AGENT_TRIES:  # Lambda 실패로 끝내 같은 이벤트의 비동기 재시도(기본 2번)를 받음
        raise AgentRetryError(f"{ntf_id} 요청 {k}: {reason}")
    log.warning("운영 Agent 진단 %d번 모두 실패: %s", k, reason)
    return {"notified": notified, "diagnosis": "code" if wrote else None}


def _code_diagnosis(store: OpsStore, now: datetime, ntf: dict, device: dict, t: dict) -> bool:
    """처리 기록 a0#0001(summary = 진단 키)이 없을 때만 진단과 기록을 한 트랜잭션으로. 키는 빈 곳을 골라
    (다른 경보 · 일반 진단이 선점해도 뒤로) 기록에 남기므로 재시도는 기록을 보고 다시 쓰지 않음."""
    ntf_id = ntf["notificationId"]
    points = out_of_range_points(t, _profile(store, device, t))
    evidence = code_evidence(t, points)
    if not evidence or store.get("traces", {"jobId": ntf_id, "sk": "a0#0001"}) is not None:
        return False
    note = (
        "traces",
        {"jobId": ntf_id, "sk": "a0#0001"} | span(1, "code_diagnosis", "tool", "", "pass"),
    )
    with contextlib.suppress(DuplicateError):  # 동시에 온 호출이 먼저 씀
        causes, recs = code_advice(t, points)
        write_diagnosis(
            store,
            t["deviceId"],
            now,
            t["alarms"],
            code_finding(t, points),
            evidence,
            None,
            None,
            causes=causes,
            recommendations=recs,
            at=code_start(ntf),
            note=note,
        )
        return True
    return False


# ── CloudWatch 경보 (SNS) ─────────────────────────────────────────────
def _sns_record(record: dict, store: OpsStore, now: datetime, wait_s: int) -> dict:
    message = ((record or {}).get("Sns") or {}).get("Message") or ""
    try:
        alarm = json.loads(message)
    except ValueError:
        alarm = None
    if not isinstance(alarm, dict) or "AlarmName" not in alarm:
        log.warning("알 수 없는 SNS 메시지 무시", extra={"sns": message[:300]})
        return {"notified": False, "diagnosis": None}
    if alarm.get("NewStateValue") != "ALARM":  # OK · INSUFFICIENT_DATA로 돌아옴 — 알릴 것 없음
        log.info("경보 해제 · 상태 변경", extra={"alarm": alarm["AlarmName"]})
        return {"notified": False, "diagnosis": None}
    at = _alarm_time(alarm, now)
    device_id, key = _alarm_device(alarm), _alarm_key(alarm)
    reason = " ".join(str(alarm.get("NewStateReason") or "").split())[:300]
    if device_id is None or key is None:
        return {"notified": _ops_notification(store, now, alarm, at, reason), "diagnosis": None}
    t = {
        "deviceId": device_id,
        "ts": at.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "tsMs": int(at.timestamp() * 1000),
    }
    latest = _latest_telemetry(store, device_id, t["tsMs"])
    return _process(store, now, t, [key], telemetry=latest, wait_s=wait_s, body=reason or None)


def _alarm_time(alarm: dict, now: datetime) -> datetime:
    """StateChangeTime(예: 2026-11-21T05:30:00.123+0000). 못 읽으면 지금."""
    try:
        return datetime.strptime(alarm["StateChangeTime"], "%Y-%m-%dT%H:%M:%S.%f%z")
    except (KeyError, TypeError, ValueError):
        return now


def _dimensions(alarm: dict) -> list[dict]:
    trigger = alarm.get("Trigger") or {}
    dims = list(trigger.get("Dimensions") or [])
    for metric in trigger.get("Metrics") or []:
        dims += ((metric.get("MetricStat") or {}).get("Metric") or {}).get("Dimensions") or []
    return dims


def _alarm_device(alarm: dict) -> str | None:
    for dim in _dimensions(alarm):
        if (dim.get("name") or dim.get("Name")) == "deviceId":
            return dim.get("value") or dim.get("Value")
    return None


def _alarm_key(alarm: dict) -> str | None:
    trigger = alarm.get("Trigger") or {}
    names = [trigger.get("MetricName")] + [
        ((m.get("MetricStat") or {}).get("Metric") or {}).get("MetricName")
        for m in trigger.get("Metrics") or []
    ]
    return next((METRIC_KEYS[n] for n in names if n in METRIC_KEYS), None)


def _latest_telemetry(store: OpsStore, device_id: str, ts_ms: int) -> dict | None:
    """경보 시각 앞 10분 안의 마지막 Telemetry — 코드 진단 근거(경보 비트 · 범위). 없으면 None."""
    try:
        rows = store.telemetry(device_id, ts_ms - BUCKET_S * 1000, 1)
        return Telemetry.model_validate(rows[-1]).model_dump(by_alias=True, mode="json") | {
            "tsMs": int(rows[-1]["tsMs"])
        }
    except (IndexError, ValidationError, KeyError):
        return None


def _ops_notification(
    store: OpsStore, now: datetime, alarm: dict, at: datetime, reason: str
) -> bool:
    """설비를 모르는 경보(파이프라인 실패 · 사이트 전체 지표) — 운영 알림 한 건. 같은 경보 · 같은 시각은 한 번."""
    name = str(alarm["AlarmName"])[:100]
    seed = hashlib.sha256(f"{name}|{alarm.get('StateChangeTime')}".encode()).digest()
    ntf_id = f"ntf_{ulid(int(at.timestamp() * 1000), seed)}"
    ts = at.strftime("%Y-%m-%dT%H:%M:%SZ")
    item = {
        "site": store.settings.site,
        "sk": f"{ts}#{ntf_id}",
        "notificationId": ntf_id,
        "ts": ts,
        "type": "alarm",
        "deviceId": None,
        "jobId": None,
        "title": f"운영 경보 · {name}",
        "body": reason or str(alarm.get("AlarmDescription") or "")[:300],
        "linkScreen": "control",
    }
    log.warning("운영 경보", extra={"alarm": name, "reason": reason})
    try:
        store.create("notifications", item, now_s=int(now.timestamp()))
    except DuplicateError:
        return False
    return True


def handler(event: dict, context: Any = None) -> dict:
    """Lambda 진입점. Runtime 대기는 남은 Lambda 시간 안에서 끝나게 줄인다."""
    configure_logging()
    remaining = getattr(context, "get_remaining_time_in_millis", None)
    wait_s = RUNTIME_WAIT_S
    if remaining:
        wait_s = max(10, min(RUNTIME_WAIT_S, int(remaining() / 1000) - LAMBDA_MARGIN_S))
    return handle(event, OpsStore(), datetime.now(UTC), wait_s=wait_s)
