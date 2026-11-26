"""경보 Lambda autobridge-alert — 알림 1건 · 10분 중복 무시 · 운영 Agent 진단 요청 · 실패 시 코드 진단."""

import copy
import json
import re
import urllib.request
from datetime import timedelta

import pytest
from boto3.dynamodb.conditions import Key
from tests.support import EnvSettings

from autobridge_ai.agents.tools.ops_tools import OpsSession
from autobridge_ai.pipeline import alert
from autobridge_ai.store.ops import OpsStore, iso_us, ulid

ULID = re.compile(r"[0-7][0-9A-HJKMNP-TV-Z]{25}")


def telemetry(ops, **kw) -> dict:
    alarms = kw.pop("alarms", {"pf": True, "freq": False, "thd": False})
    return {
        "deviceId": ops.device, "ts": "2026-11-21T05:30:00Z", "tsMs": int(ops.now.timestamp() * 1000),
        "volt": 220.9, "curr": 10.0, "powerKw": 3.5, "energyKwh": 100.0, "pf": 0.82, "freqHz": 60.0,
        "alarms": alarms, "status": "ok", "profileVersion": 1, "ttl": 1,
    } | kw  # fmt: skip


def scan(store, name):
    return store._table(name).scan()["Items"]


def with_runtime(store, arn) -> OpsStore:
    return OpsStore(EnvSettings(ops_runtime_arn=arn), dynamodb=store.db, s3=store.s3)


def test_no_alarm_or_bad_event_ignored(ops):
    off = {"pf": False, "freq": False, "thd": False}
    assert alert.handle(telemetry(ops, alarms=off), ops.store, ops.now)["notified"] is False
    assert alert.handle({"deviceId": "x"}, ops.store, ops.now)["notified"] is False
    assert scan(ops.store, "notifications") == []


def test_alarm_writes_notification_and_code_diagnosis_without_runtime(ops):
    ops.store._table("devices").put_item(Item={"deviceId": ops.device, "name": "BMS / 3F / PM-01"})
    out = alert.handle(telemetry(ops), ops.store, ops.now)
    assert out == {"notified": True, "diagnosis": "code"}
    [n] = scan(ops.store, "notifications")
    assert (n["type"], n["linkScreen"], n["jobId"]) == ("alarm", "control", None)
    assert n["title"] == "BMS / 3F / PM-01 · 역률 경보" and n["body"] == "역률 0.82"
    assert n["sk"] == f"2026-11-21T05:30:00Z#{n['notificationId']}"
    [d] = scan(ops.store, "diagnoses")
    assert d["evidence"] == [
        {"page": 8, "row": None, "text": "1) Bit 3 : 역률 이상 (0 : 정상, 1 : 이상)"}
    ]
    assert "30527번 3번 비트" in d["finding"] and d["suggestedRequestId"] is None


def test_notification_rounds_float32_readings(ops):
    """float32로 읽은 역률 0.949999988…은 알림 글에 0.95로 보인다."""
    alarms = {"pf": True, "freq": True, "thd": False}
    t = telemetry(ops, pf=0.949999988079071, freqHz=59.900001525878906, alarms=alarms)
    n = alert.notification(t, ["pf", "freq"], "PM-01", "main")
    assert n["body"] == "역률 0.95 · 주파수 59.9 Hz"


def test_same_alarm_within_bucket_notified_once(ops):
    alert.handle(telemetry(ops), ops.store, ops.now)
    later = telemetry(ops, ts="2026-11-21T05:35:00Z", tsMs=telemetry(ops)["tsMs"] + 5 * 60_000)
    assert alert.handle(later, ops.store, ops.now + timedelta(minutes=5))["notified"] is False
    other = telemetry(ops, alarms={"pf": True, "freq": True, "thd": False})
    assert alert.handle(other, ops.store, ops.now)["notified"] is True
    assert len(scan(ops.store, "notifications")) == 2


def put_device(ops) -> None:
    ops.store._table("devices").put_item(Item={"deviceId": ops.device, "name": "PM-01",
                                               "profileId": "p1", "profileVersion": 1})  # fmt: skip
    ops.store.s3.put_object(Bucket=ops.store.settings.bucket, Key="profiles/p1/v1/profile.json",
                            Body=json.dumps(ops.profile).encode())  # fmt: skip


def test_out_of_range_only_uses_profile_evidence(ops):
    """경보 비트 없이 범위 벗어남만 — 범위 밖 포인트(역률 -1~1)의 프로파일 근거 쪽 · 원문을 붙임."""
    put_device(ops)
    off = {"pf": False, "freq": False, "thd": False}
    alert.handle(telemetry(ops, alarms=off, status="out_of_range", pf=1.7), ops.store, ops.now)
    [n] = scan(ops.store, "notifications")
    assert n["title"].endswith("값 범위 벗어남")
    [d] = scan(ops.store, "diagnoses")
    pf = next(p for p in ops.profile["points"] if p["pointId"] == "pf_total")["evidence"]
    assert d["evidence"] == [pf] and d["evidence"][0]["page"] == 1
    assert "pf_total" in d["finding"] and "범위를 벗어났습니다" in d["finding"]


@pytest.mark.parametrize(
    ("kw", "expected"),
    [
        ({"powerKw": 1.2e9}, ["power_active_total"]),  # raw * 0.001 → raw 1.2e12 W가 range 밖
        ({"powerKw": 9.9e8}, []),  # raw 9.9e11 W는 range 안 (kW 값만 보면 범위 밖이 아님)
        ({"energyKwh": 2e9}, []),  # Giga 합산 — raw를 되돌릴 수 없어 원인으로 단정하지 않음
    ],
)
def test_out_of_range_points_compare_raw_like_gateway(ops, kw, expected):
    event = telemetry(ops, status="out_of_range", **kw)
    assert [p["pointId"] for p in alert.out_of_range_points(event, ops.profile)] == expected


def test_raw_value_only_for_raw_linear_expr():
    point = {"transform": {"expr": "raw / 10 + 2"}}
    assert alert.raw_value(point, 12.0) == pytest.approx(100.0)
    assert alert.raw_value({"transform": {"expr": "raw * raw"}}, 4.0) is None
    assert alert.raw_value({"transform": {"expr": "raw * 0"}}, 4.0) is None


def test_out_of_range_without_evidence_writes_no_diagnosis(ops, monkeypatch):
    """원인 포인트를 찾지 못하면(프로파일 없음 · 범위 안) 근거 없는 진단은 쓰지 않고 Agent만 한 번 부름."""
    calls = []
    monkeypatch.setattr(alert, "request_diagnosis", lambda *a: calls.append(a) or {"stop": "x"})
    off = {"pf": False, "freq": False, "thd": False}
    event = telemetry(ops, alarms=off, status="out_of_range")
    assert alert.handle(event, ops.store, ops.now) == {"notified": True, "diagnosis": None}
    put_device(ops)  # 프로파일은 있지만 모든 값이 범위 안
    store = with_runtime(ops.store, "http://agent-runtime:8080")
    later = telemetry(ops, alarms=off, status="out_of_range", ts="2026-11-21T05:40:00Z",
                      tsMs=event["tsMs"] + 600_000)  # fmt: skip
    with pytest.raises(alert.AgentRetryError):  # 진단 없이 끝남 → Lambda 재시도로
        alert.handle(later, store, ops.now)
    assert len(calls) == 1
    other = later | {
        "ts": "2026-11-21T05:40:05Z",
        "tsMs": later["tsMs"] + 5000,
    }  # 같은 칸 다음 메시지
    assert alert.handle(other, store, ops.now) == {"notified": False, "diagnosis": None}
    assert scan(ops.store, "diagnoses") == [] and len(calls) == 1


def code_diag(ops):
    """이 경보의 코드 진단 — 처리 기록 a0#0001의 summary가 그 진단 키."""
    [n] = scan(ops.store, "notifications")
    rec = ops.store.get("traces", {"jobId": n["notificationId"], "sk": "a0#0001"})
    return n, rec, ops.store.get("diagnoses", {"deviceId": ops.device, "createdAt": rec["summary"]})


@pytest.mark.parametrize(
    ("reply", "kind"), [({"diagnosis": {"x": 1}}, "agent"), ({"stop": "no_report"}, "code")]
)
def test_runtime_called(ops, monkeypatch, reply, kind):
    calls = []
    monkeypatch.setattr(
        alert, "request_diagnosis", lambda arn, p, *_: calls.append((arn, p)) or reply
    )
    store = with_runtime(ops.store, "http://agent-runtime:8080")
    if kind == "agent":
        assert alert.handle(telemetry(ops), store, ops.now)["diagnosis"] == kind
    else:  # 진단 없이 끝남 → Lambda를 실패로 끝내 재시도를 받음 (코드 진단은 남음)
        with pytest.raises(alert.AgentRetryError):
            alert.handle(telemetry(ops), store, ops.now)
    assert calls[0][1]["deviceId"] == ops.device and "pf" in calls[0][1]["prompt"]
    n, rec, d = code_diag(ops)  # 코드 진단 1건 (Agent 진단은 Runtime이 씀)
    assert d["suggestedRequestId"] is None and d["createdAt"].startswith("2026-11-21T05:30:00.")
    assert (rec["tool"], rec["kind"]) == ("code_diagnosis", "tool")
    assert calls[0][1]["alert"] == {"notificationId": n["notificationId"], "attempt": 1}


def test_runtime_failure_raises_for_lambda_retry(ops, monkeypatch):
    def boom(*_):
        raise TimeoutError

    monkeypatch.setattr(alert, "request_diagnosis", boom)
    store = with_runtime(ops.store, "arn:aws:bedrock-agentcore:ap-northeast-2:0:runtime/x")
    with pytest.raises(alert.AgentRetryError, match="TimeoutError"):
        alert.handle(telemetry(ops), store, ops.now)
    assert len(scan(ops.store, "diagnoses")) == 1  # 코드 진단은 남음


def test_request_diagnosis_local_http(monkeypatch):
    class Resp:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def read(self):
            return b'{"diagnosis": null}'

    seen = {}
    monkeypatch.setattr(urllib.request, "urlopen",
                        lambda req, timeout: seen.update(url=req.full_url) or Resp())  # fmt: skip
    out = alert.request_diagnosis("http://rt:8080/", {"deviceId": "d"}, "ap-northeast-2")
    assert out == {"diagnosis": None} and seen["url"] == "http://rt:8080/invocations"


class Crash(BaseException):
    """Lambda가 제한 시간 등으로 그 자리에서 멈춤 (except Exception에 잡히지 않음)."""


def fake_agent(ops, calls):
    """운영 Agent 흉내 — 실제 OpsSession.report_diagnosis로 진단 + 끝 기록(pass)을 한 트랜잭션으로 씀."""

    def run(arn, payload, *_):
        calls.append(payload)
        s = OpsSession(ops.device, ops.profile, ops.store, alert=payload["alert"], clock=lambda: ops.now)  # fmt: skip
        ev = [{"page": 8, "row": None, "text": "1) Bit 3 : 역률 이상 (0 : 정상, 1 : 이상)"}]
        out = s.report_diagnosis("역률 경보가 켜졌습니다.", ev)
        return {"diagnosis": s.diagnosis if out["ok"] else None, "stop": "done"}

    return run


def agent_sks(ops, seq):
    return sorted((i["sk"], i["result"]) for i in scan(ops.store, "traces") if i["seq"] == seq and i["tool"] == "ops_agent")  # fmt: skip


def test_crash_before_agent_recovered_by_lambda_retries(ops, monkeypatch):
    """요청 기록(a1#0001) 뒤 Agent 응답 전에 멈춤 → Lambda 첫 재시도(1분 뒤)는 임대 안이라 부르지 않지만 실패로 끝내
    두 번째 재시도(그 2분 뒤)를 받고, 그때 복구. 다른 메시지는 부르지 않고, 완료 뒤 재전달은 부르지 않음."""
    calls = []
    monkeypatch.setattr(alert, "request_diagnosis", lambda *a: (_ for _ in ()).throw(Crash()))
    store = with_runtime(ops.store, "http://agent-runtime:8080")
    with pytest.raises(Crash):
        alert.handle(telemetry(ops), store, ops.now)
    assert len(scan(ops.store, "diagnoses")) == 1 and agent_sks(ops, 1) == [("a1#0001", None)]
    # 무관한 진단(다른 경보 · 대화)이 그 사이 더 새 시각으로 남아도 이 경보는 완료로 보지 않음
    ops.store._table("diagnoses").put_item(Item={"deviceId": ops.device, "createdAt": "2026-11-21T05:31:00.000000Z"})  # fmt: skip
    monkeypatch.setattr(alert, "request_diagnosis", fake_agent(ops, calls))
    other = telemetry(ops, ts="2026-11-21T05:30:05Z", tsMs=telemetry(ops)["tsMs"] + 5000)
    assert alert.handle(other, store, ops.now)["diagnosis"] is None and calls == []
    # Lambda 비동기 재시도 — 첫 번째는 임대 안, 두 번째는 임대(Runtime 대기 상한 + 여유)가 지난 뒤
    first, second = ops.now + timedelta(minutes=1), ops.now + timedelta(seconds=alert.LEASE_S + 1)
    with pytest.raises(
        alert.AgentRetryError, match="끝나지 않음"
    ):  # 성공으로 끝내 복구 기회를 잃지 않음
        alert.handle(telemetry(ops), store, first)
    assert calls == []
    assert alert.handle(telemetry(ops), store, second) == {"notified": False, "diagnosis": "agent"}
    assert len(calls) == 1 and agent_sks(ops, 2) == [("a2#0002", "pass")]
    assert alert.handle(telemetry(ops), store, second)["diagnosis"] is None and len(calls) == 1


def test_retry_after_crash_between_notification_and_diagnosis(ops, monkeypatch):
    """알림을 쓴 직후 중단 → 같은 이벤트 재시도가 진단을 채우고 Agent를 한 번만 부름."""
    calls = []
    monkeypatch.setattr(alert, "request_diagnosis", fake_agent(ops, calls))
    store = with_runtime(ops.store, "http://agent-runtime:8080")
    real = alert.write_diagnosis

    def crash(*_, **__):
        raise RuntimeError("Lambda 중단")

    monkeypatch.setattr(alert, "write_diagnosis", crash)
    with pytest.raises(RuntimeError):
        alert.handle(telemetry(ops), store, ops.now)
    assert len(scan(ops.store, "notifications")) == 1 and scan(ops.store, "diagnoses") == []
    monkeypatch.setattr(alert, "write_diagnosis", real)
    later = ops.now + timedelta(minutes=2)
    assert alert.handle(telemetry(ops), store, later) == {"notified": False, "diagnosis": "agent"}
    assert len(scan(ops.store, "diagnoses")) == 2 and len(calls) == 1
    next_msg = telemetry(ops, ts="2026-11-21T05:31:00Z", tsMs=telemetry(ops)["tsMs"] + 60_000)
    for event in (telemetry(ops), next_msg):  # 끝난 뒤의 재시도 · 같은 칸의 다음 메시지
        assert alert.handle(event, store, later) == {"notified": False, "diagnosis": None}
    assert len(scan(ops.store, "notifications")) == 1 and len(scan(ops.store, "diagnoses")) == 2
    assert len(calls) == 1


def test_preempted_diagnosis_keys_do_not_lose_or_fake_alert(ops, monkeypatch):
    """다른 경보 · 일반 진단이 코드 진단의 첫 후보 키를 먼저 차지 → 다음 빈 키에 쓰고 기록에 남김. 재시도는 그 키를
    다시 쓰고(새로 쓰지 않음), 선점한 항목을 이 경보의 완료로 보지 않음."""
    ntf = alert.notification(telemetry(ops), ["pf"], ops.device, "main")
    first = iso_us(alert.code_start(ntf))
    ops.store._table("diagnoses").put_item(Item={"deviceId": ops.device, "createdAt": first})
    calls = []
    monkeypatch.setattr(alert, "request_diagnosis", fake_agent(ops, calls))
    store = with_runtime(ops.store, "http://agent-runtime:8080")
    assert alert.handle(telemetry(ops), store, ops.now)["diagnosis"] == "agent" and len(calls) == 1
    _, rec, d = code_diag(ops)
    assert rec["summary"] > first and d["finding"].startswith("장비가")
    assert alert.handle(telemetry(ops), store, ops.now)["diagnosis"] is None
    assert len(scan(ops.store, "diagnoses")) == 3 and len(calls) == 1  # 선점 1 + 코드 1 + Agent 1


def test_same_second_diagnoses_get_distinct_keys(ops):
    """같은 초의 서로 다른 경보의 코드 진단, 일반 진단 두 건이 모두 남고 글자순 = 시간순."""
    alert.handle(telemetry(ops), ops.store, ops.now)  # 역률
    both = {"pf": True, "freq": True, "thd": False}
    alert.handle(telemetry(ops, alarms=both), ops.store, ops.now)  # 같은 초 다른 경보
    for _ in range(2):
        alert.write_diagnosis(ops.store, ops.device, ops.now, both, "f", [], None, None)
    created = sorted(d["createdAt"] for d in scan(ops.store, "diagnoses"))
    assert len(set(created)) == 4 and created[:2] == [
        "2026-11-21T05:30:00.000000Z", "2026-11-21T05:30:00.000001Z"]  # fmt: skip
    assert all(c.startswith("2026-11-21T05:30:00.") and c.endswith("Z") for c in created)


def test_notification_id_is_ulid_and_same_within_bucket(ops):
    """알림 id = ntf_ + ULID(칸 시작 시각 + 설비 · 경보) — 같은 칸의 재전달 · 다른 시각 메시지에서 같고, 칸이 다르면 다름."""
    a = alert.notification(telemetry(ops), ["pf"], "PM-01", "main")["notificationId"]
    b = alert.notification(telemetry(ops, ts="2026-11-21T05:39:59Z", tsMs=telemetry(ops)["tsMs"] + 599_000), ["pf"], "PM-01", "main")["notificationId"]  # fmt: skip
    c = alert.notification(telemetry(ops, tsMs=telemetry(ops)["tsMs"] + 600_000), ["pf"], "PM-01", "main")["notificationId"]  # fmt: skip
    assert a == b != c and ULID.fullmatch(a[4:]) and a.startswith("ntf_")
    assert (
        a[4:14] == ulid(int(ops.now.timestamp() * 1000), b"\0" * 10)[:10]
    )  # 앞 10자 = 칸 시작 시각


def test_notification_sk_is_alert_time_and_found_by_since(ops):
    """sk = 실제 알림 시각#id — 10분 칸 시작(05:30)과 알림 시각(05:34:10) 사이의 since로도 보임."""
    event = telemetry(ops, ts="2026-11-21T05:34:10Z", tsMs=telemetry(ops)["tsMs"] + 250_000)
    assert alert.handle(event, ops.store, ops.now)["notified"]
    again = event | {"ts": "2026-11-21T05:39:59Z", "tsMs": event["tsMs"] + 349_000}  # 같은 칸
    assert alert.handle(again, ops.store, ops.now)["notified"] is False
    [n] = scan(ops.store, "notifications")
    assert n["sk"] == f"2026-11-21T05:34:10Z#{n['notificationId']}"
    since = Key("site").eq("main") & Key("sk").gt("2026-11-21T05:32:00Z")
    assert len(ops.store._table("notifications").query(KeyConditionExpression=since)["Items"]) == 1


def test_zero_read_fallback_not_named_as_cause(ops):
    """못 읽은 칸은 게이트웨이가 0.0으로 채움 — 0이 range 밖(주파수 40~70.5)이어도 원인으로 단정하지 않음."""
    profile = copy.deepcopy(ops.profile)
    freq = next(p for p in profile["points"] if p["pointId"] == "freq")
    freq["range"] = [40.0, 70.5]
    assert alert.out_of_range_points(telemetry(ops, freqHz=0.0), profile) == []
    assert [p["pointId"] for p in alert.out_of_range_points(telemetry(ops, freqHz=80.0), profile)] == ["freq"]  # fmt: skip


def test_concurrent_messages_of_one_alert_make_one_notification(ops, monkeypatch):
    """시각이 다른 두 메시지가 동시에 처리됨 — 두 번째가 먼저 커밋해도 알림 · 처리 기록 트랜잭션은 하나만 이김."""
    second = telemetry(ops, ts="2026-11-21T05:30:01Z", tsMs=telemetry(ops)["tsMs"] + 1000)
    real, inner = ops.store.create_all, []

    def interleave(items, **kw):  # 첫 메시지가 쓰기 직전에 두 번째 메시지가 끼어들어 끝까지 처리됨
        if not inner:
            inner.append(None)
            inner[0] = alert.handle(second, ops.store, ops.now)
        return real(items, **kw)

    monkeypatch.setattr(ops.store, "create_all", interleave)
    assert alert.handle(telemetry(ops), ops.store, ops.now)["notified"] is False
    assert inner[0]["notified"] is True
    [n] = scan(ops.store, "notifications")
    assert n["ts"] == "2026-11-21T05:30:01Z" and len(scan(ops.store, "diagnoses")) == 1
    start = ops.store.get("traces", {"jobId": n["notificationId"], "sk": "a0#0000"})
    assert (start["tool"], start["kind"]) == ("notify", "tool") and len(
        scan(ops.store, "traces")
    ) == 2


def test_same_event_delivered_twice_concurrently_calls_agent_once(ops, monkeypatch):
    """같은 이벤트가 동시에 두 번 — Agent 응답을 기다리는 동안 온 두 번째는 부르지 않고 실패로 끝나 재시도를 받음."""
    calls, nested = [], []
    store = with_runtime(ops.store, "http://agent-runtime:8080")
    agent = fake_agent(ops, calls)

    def slow_agent(arn, payload, *rest):
        if not nested:
            with pytest.raises(alert.AgentRetryError, match="끝나지 않음"):
                alert.handle(telemetry(ops), store, ops.now)
            nested.append(True)
        return agent(arn, payload, *rest)

    monkeypatch.setattr(alert, "request_diagnosis", slow_agent)
    assert alert.handle(telemetry(ops), store, ops.now)["diagnosis"] == "agent"
    assert nested == [True] and len(calls) == 1 and agent_sks(ops, 1) == [("a1#0001", None)]
    assert (
        alert.handle(telemetry(ops), store, ops.now)["diagnosis"] is None
    )  # 두 번째의 재시도: 완료


def test_agent_failure_retried_by_lambda_without_duplicate_calls(ops, monkeypatch):
    """Runtime 일시 오류 → Lambda 재시도(같은 이벤트)가 기다림 없이 다음 요청으로 복구. 끝 기록 a1 fail · a2 fail ·
    a3 pass(Agent가 진단과 함께 씀)."""
    calls, agent = [], fake_agent(ops, [])
    replies = iter([TimeoutError, {"stop": "no_report"}, "ok"])

    def flaky(arn, payload, *rest):
        calls.append(payload)
        reply = next(replies)
        if reply is TimeoutError:
            raise TimeoutError
        return agent(arn, payload, *rest) if reply == "ok" else reply

    monkeypatch.setattr(alert, "request_diagnosis", flaky)
    store = with_runtime(ops.store, "http://agent-runtime:8080")
    for when in (
        1,
        3,
    ):  # Lambda 재시도 간격 (1분 · 그 2분 뒤) — 끝 기록이 있어 임대를 기다리지 않음
        with pytest.raises(alert.AgentRetryError):
            alert.handle(telemetry(ops), store, ops.now + timedelta(minutes=when - 1))
    assert (
        alert.handle(telemetry(ops), store, ops.now + timedelta(minutes=3))["diagnosis"] == "agent"
    )
    assert agent_sks(ops, 2) == [("a1#0002", "fail"), ("a2#0002", "fail"), ("a3#0002", "pass")]
    assert alert.handle(telemetry(ops), store, ops.now)["diagnosis"] is None and len(calls) == 3


def test_agent_gives_up_after_max_tries(ops, monkeypatch):
    calls = []
    monkeypatch.setattr(alert, "request_diagnosis", lambda *a: calls.append(a) or {"stop": "no_report"})  # fmt: skip
    store = with_runtime(ops.store, "http://agent-runtime:8080")
    for _ in range(alert.MAX_AGENT_TRIES - 1):
        with pytest.raises(alert.AgentRetryError):
            alert.handle(telemetry(ops), store, ops.now)
    assert (
        alert.handle(telemetry(ops), store, ops.now)["diagnosis"] is None
    )  # 마지막은 성공으로 끝냄
    assert alert.agent_state(ops.store, scan(ops.store, "notifications")[0]["notificationId"], ops.now)[0] == "spent"  # fmt: skip
    assert alert.handle(telemetry(ops), store, ops.now)["diagnosis"] is None
    assert len(calls) == alert.MAX_AGENT_TRIES


# ── CloudWatch 경보 (SNS) ─────────────────────────────────────────────
def sns(message) -> dict:
    text = message if isinstance(message, str) else json.dumps(message)
    return {"Records": [{"EventSource": "aws:sns", "Sns": {"Message": text}}]}


def cloudwatch_alarm(device: str | None, metric: str = "pf", state: str = "ALARM") -> dict:
    trigger = {"MetricName": metric, "Namespace": "AutoBridge/Meter", "Dimensions": []}
    if device:
        trigger["Dimensions"] = [{"name": "deviceId", "value": device}]
    return {
        "AlarmName": "autobridge-meter-pf-low",
        "AlarmDescription": "Power factor below 0.9",
        "NewStateValue": state,
        "NewStateReason": "Threshold Crossed: 1 datapoint [0.82] was less than 0.9.",
        "StateChangeTime": "2026-11-21T05:30:00.123+0000",
        "Trigger": trigger,
    }


def test_sns_device_alarm_makes_notification_diagnosis_and_asks_agent(ops, monkeypatch):
    """설비 차원이 있는 CloudWatch 경보 — 그 설비 알림 + 최근 Telemetry로 코드 진단 + 운영 Agent 요청."""
    ops.put_telemetry([0.82])
    calls = []
    monkeypatch.setattr(alert, "request_diagnosis", fake_agent(ops, calls))
    store = with_runtime(ops.store, "http://agent-runtime:8080")
    out = alert.handle(sns(cloudwatch_alarm(ops.device)), store, ops.now)
    assert out == {"records": [{"notified": True, "diagnosis": "agent"}]}
    [n] = scan(ops.store, "notifications")
    assert (n["deviceId"], n["ts"], n["title"]) == (ops.device, "2026-11-21T05:30:00Z", f"{ops.device} · 역률 경보")  # fmt: skip
    assert "0.82" in n["body"]
    assert len(scan(ops.store, "diagnoses")) == 2 and len(calls) == 1  # 코드 진단 + Agent 진단
    again = alert.handle(sns(cloudwatch_alarm(ops.device)), store, ops.now)  # SNS 재전달
    assert again == {"records": [{"notified": False, "diagnosis": None}]} and len(calls) == 1


def test_sns_alarm_without_device_leaves_ops_notification_once(ops):
    alarm = cloudwatch_alarm(None) | {"AlarmName": "autobridge-pipeline-failed"}
    assert alert.handle(sns(alarm), ops.store, ops.now)["records"][0]["notified"] is True
    assert alert.handle(sns(alarm), ops.store, ops.now)["records"][0]["notified"] is False
    [n] = scan(ops.store, "notifications")
    assert n["deviceId"] is None and n["title"] == "운영 경보 · autobridge-pipeline-failed"
    assert scan(ops.store, "diagnoses") == []


def test_sns_unknown_or_resolved_messages_are_logged_not_raised(ops, caplog):
    budget = "AWS Budget Notification November 21, 2026\nAWS Account 123456789012"  # Budgets는 글
    ok_state = cloudwatch_alarm(ops.device, state="OK")
    for event in (sns(budget), sns(ok_state), {"Records": [{}]}, {"detail-type": "x"}):
        out = alert.handle(event, ops.store, ops.now)
        assert "notified" in json.dumps(out)
    assert scan(ops.store, "notifications") == []
    assert any("SNS" in r.getMessage() for r in caplog.records if r.levelname == "WARNING")


def test_handler_waits_within_lambda_time(monkeypatch):
    seen = {}
    monkeypatch.setattr(alert, "OpsStore", lambda: None)
    monkeypatch.setattr(alert, "handle", lambda event, store, now, *, wait_s: seen.update(wait=wait_s))  # fmt: skip

    class Context:
        def get_remaining_time_in_millis(self) -> int:
            return 120_000

    alert.handler({}, Context())
    assert seen["wait"] == 120 - alert.LAMBDA_MARGIN_S
    alert.handler({}, None)
    assert seen["wait"] == alert.RUNTIME_WAIT_S < 240 and alert.LEASE_S > alert.RUNTIME_WAIT_S
