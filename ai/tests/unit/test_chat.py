"""I3 대화 — 설비 대화(운영 Agent Runtime, 가짜) · 작업 대화(읽기만 + 가짜 Bedrock) → autobridge_jobs (moto)."""

import contextlib
import json
import time
import urllib.request
from types import SimpleNamespace

import jsonschema
import pytest
from fastapi.testclient import TestClient

from autobridge_ai.api import main, wiring
from autobridge_ai.api.chat import AgentChat
from autobridge_ai.api.services import ApiError
from autobridge_ai.contracts.internal_models import ChatTask
from autobridge_ai.settings import Settings, get_settings
from autobridge_ai.store.registry import plain

CHAT = "job_01JD3U0A2B3C4D5E6F7G8H9J0K"
REVIEW = "job_01JD3R0A2B3C4D5E6F7G8H9J0K"  # tests/conftest.py review_job
ANSWER = {"diagnosis": {"finding": "B상 전류가 0입니다.", "evidence": [{"page": 3, "row": 1, "text": "t"}]}, "requestId": None}  # fmt: skip
EVIDENCE = {"type": "object", "required": ["page", "row", "text"], "properties": {"page": {"type": "integer"}, "row": {"type": ["integer", "null"]}, "text": {"type": "string"}}}  # fmt: skip
CHAT_RESULT = {  # ChatResult 모양 (계약 파일에는 아직 스키마가 없음)
    "type": "object",
    "required": ["answer", "evidence", "agent", "createdRequestId"],
    "properties": {
        "answer": {"type": "string"},
        "evidence": {"type": "array", "items": EVIDENCE},
        "agent": {"enum": ["repair", "ops"]},
        "createdRequestId": {"type": ["string", "null"]},
    },
}


@pytest.fixture
def chat_db(review_job):
    ddb, _ = review_job
    ddb.Table("autobridge_jobs").put_item(Item={"jobId": CHAT, "type": "chat", "status": "queued"})
    return ddb


def _task(device: str | None = "dev_1", context: str | None = REVIEW) -> ChatTask:
    return ChatTask(jobId=CHAT, prompt="왜?", contextJobId=context, deviceId=device, screen="review", mode=None)  # fmt: skip


def _job(ddb) -> dict:
    return plain(ddb.Table("autobridge_jobs").get_item(Key={"jobId": CHAT})["Item"])


def test_device_chat_calls_ops_runtime(chat_db):
    calls = []
    chat = AgentChat(get_settings(), lambda *a: calls.append(a) or ANSWER, dynamodb=chat_db, background=False)  # fmt: skip
    chat.start(_task())
    job = _job(chat_db)
    assert job["status"] == "done" and job["result"]["agent"] == "ops"
    assert job["result"]["answer"] == "B상 전류가 0입니다."
    assert calls[0][1] == {"deviceId": "dev_1", "prompt": "왜?"}


def test_device_chat_records_ops_agent_tokens(chat_db):
    out = ANSWER | {"usage": {"input": 1200, "output": 300}}
    chat = AgentChat(get_settings(), lambda *a: out, dynamodb=chat_db, background=False)
    chat.start(_task())
    job = _job(chat_db)
    assert job["tokens"] == {"input": 1200, "output": 300}
    assert job.get("costUsd") is None or job["costUsd"] > 0


def test_device_chat_reports_proposal_without_diagnosis(chat_db):
    """운영 Agent가 제어 제안만 만들고 진단 전에 상한에 걸려도 '답을 만들지 못했습니다'가 아니라 제안을 알림."""
    out = {"diagnosis": None, "requestId": "cr_1", "stop": "limit_tokens"}
    chat = AgentChat(get_settings(), lambda *a: out, dynamodb=chat_db, background=False)
    chat.start(_task())
    result = _job(chat_db)["result"]
    assert "cr_1" in result["answer"] and "승인" in result["answer"]
    assert result["createdRequestId"] == "cr_1"


def test_review_chat_reads_job_and_answers(chat_db, fake_bedrock):
    """계약 예시처럼 deviceId 없이 검토 화면에서 — 작업 · 포인트를 읽고 모델 1번, 근거는 코드가 붙임."""
    ev = {"page": 1, "row": 22, "text": "30003 2 4 평균 전류 0 ~ 999.9k A F004 R O"}
    chat_db.Table("autobridge_job_points").update_item(
        Key={"jobId": REVIEW, "pointId": "curr_avg"},
        UpdateExpression="SET evidence = :e, editedChanges = :c",
        ExpressionAttributeValues={":e": ev, ":c": {"source": {"wordOrder": "CDAB"}}},
    )  # fmt: skip
    bedrock = fake_bedrock(lambda kw: {"answer": "평균 전류는 30003번입니다.", "pointIds": ["curr_avg", "없는_id"]})  # fmt: skip
    AgentChat(get_settings(), dynamodb=chat_db, bedrock=bedrock, background=False).start(
        _task(None)
    )
    job = _job(chat_db)
    assert job["status"] == "done"
    jsonschema.validate(job["result"], CHAT_RESULT)
    assert job["result"]["agent"] == "repair" and job["result"]["evidence"][0]["text"] == ev["text"]
    assert len(job["result"]["evidence"]) == 1  # 목록에 없는 포인트는 근거로 쓰지 않음
    sent = bedrock.calls[0]["messages"][0]["content"][0]["text"]
    assert "curr_avg" in sent and "CDAB" in sent  # 포인트 목록 · 사람 수정("왜 고쳐졌어?")을 읽음
    assert job["tokens"] == {
        "input": 100,
        "output": 50,
    }  # 모델이 쓴 토큰을 작업에 남김 (Agent 기록)


def test_chat_without_job_or_device_answers_from_empty_facts(chat_db, fake_bedrock):
    """계약 ChatRequest는 jobId · deviceId가 둘 다 null일 수 있음 (첫 화면) — 작업을 읽지 않고 답함."""
    bedrock = fake_bedrock(
        lambda kw: {"answer": "작업을 고르면 답할 수 있습니다.", "pointIds": ["x"]}
    )
    AgentChat(get_settings(), dynamodb=chat_db, bedrock=bedrock, background=False).start(
        _task(None, context=None)
    )
    job = _job(chat_db)
    assert job["status"] == "done" and job["result"]["evidence"] == []
    sent = bedrock.calls[0]["messages"][0]["content"][0]["text"]
    assert '"points": []' in sent


def test_chat_failures(chat_db, fake_bedrock):
    def boom(*_):
        raise TimeoutError("runtime")

    AgentChat(get_settings(), boom, dynamodb=chat_db, background=False).start(_task())
    assert _job(chat_db)["error"]["code"] == "UPSTREAM_AI_FAILED"
    chat_db.Table("autobridge_jobs").update_item(
        Key={"jobId": CHAT}, UpdateExpression="SET #s = :q", ExpressionAttributeNames={"#s": "status"},
        ExpressionAttributeValues={":q": "queued"},
    )  # fmt: skip
    chat = AgentChat(get_settings(), dynamodb=chat_db, bedrock=fake_bedrock(lambda kw: "x"), background=False)  # fmt: skip
    chat.start(_task(None, context="job_none"))  # 보고 있던 작업이 없음
    assert _job(chat_db)["status"] == "failed"
    with pytest.raises(ApiError) as err:  # 설비 대화인데 운영 Agent가 아직 없음 → 501
        chat.start(_task())
    assert err.value.status == 501
    chat.run(_task())  # 이미 처리된 작업(failed)은 건드리지 않음
    assert "result" not in _job(chat_db)


def test_wiring_uses_ai09_runtime_call(chat_db, api_env, monkeypatch):
    """ARN이 없으면 설비 대화 501. 있으면 `pipeline.alert.request_diagnosis`(실제 코드)로
    운영 Agent Runtime `/invocations`를 부르고(HTTP만 가짜) 202 → done (ChatResult)."""
    from autobridge_ai.agents.ops_agent import OpsResult
    from autobridge_ai.pipeline import alert

    headers = {"X-Internal-Token": "test-token"}
    body = {"jobId": CHAT, "prompt": "왜?", "contextJobId": REVIEW, "deviceId": "dev_1", "screen": "agent"}  # fmt: skip
    res = TestClient(main.create_app(wiring.build_services())).post("/v1/chat", json=body, headers=headers)  # fmt: skip
    assert (res.status_code, res.json()["code"]) == (501, "INTERNAL")
    diagnosis = {
        "finding": "역률이 낮습니다.",
        "evidence": [{"page": 7, "row": None, "text": "PF"}],
    }
    reply = OpsResult(diagnosis=diagnosis, request_id="cr_1", stop="done").to_dict()
    sent = []

    def runtime(req, timeout):  # 운영 Agent Runtime HTTP만 가짜
        sent.append((req.full_url, json.loads(req.data)))
        return contextlib.nullcontext(SimpleNamespace(read=lambda: json.dumps(reply).encode()))

    monkeypatch.setattr(urllib.request, "urlopen", runtime)
    api_env.setenv("AUTOBRIDGE_OPS_RUNTIME_ARN", "http://agent-runtime:8080")
    services = wiring.build_services(Settings())
    assert isinstance(services.chat, AgentChat)
    assert services.chat.invoke is alert.request_diagnosis
    assert TestClient(main.create_app(services)).post("/v1/chat", json=body, headers=headers).status_code == 202  # fmt: skip
    for _ in range(50):  # 백그라운드 스레드
        if _job(chat_db)["status"] == "done":
            break
        time.sleep(0.1)
    result = _job(chat_db)["result"]
    jsonschema.validate(result, CHAT_RESULT)
    assert (result["answer"], result["createdRequestId"], result["agent"]) == ("역률이 낮습니다.", "cr_1", "ops")  # fmt: skip
    assert sent == [
        ("http://agent-runtime:8080/invocations", {"deviceId": "dev_1", "prompt": "왜?"})
    ]


@pytest.fixture
def diag_db(ops):
    """운영 표(ops) 위에 jobs 표 + 새 진단 작업 (같은 moto)."""
    db = ops.store.db
    db.create_table(
        TableName="autobridge_jobs",
        KeySchema=[{"AttributeName": "jobId", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "jobId", "AttributeType": "S"}],
        BillingMode="PAY_PER_REQUEST",
    )
    db.Table("autobridge_jobs").put_item(Item={"jobId": CHAT, "type": "diagnosis", "status": "queued"})  # fmt: skip
    return db


def _diag_task(ops, prompt="역률 봐 줘") -> ChatTask:
    return ChatTask.model_validate({"jobId": CHAT, "prompt": prompt, "contextJobId": None,
                                    "deviceId": ops.device, "screen": "agent", "mode": "diagnosis"})  # fmt: skip


def _chat(ops, db, invoke=None) -> AgentChat:
    return AgentChat(ops.store.settings, invoke, dynamodb=db, background=False, ops_store=ops.store,
                     clock=lambda: ops.now)  # fmt: skip


def _diagnoses(ops) -> list[dict]:
    return plain(ops.store._table("diagnoses").scan()["Items"])


def test_new_diagnosis_without_runtime_writes_code_diagnosis(ops, diag_db):
    """E6: Runtime이 없어도(로컬) 501 없이 최근 경보 비트로 코드 진단 1건 — 원인 · 권고 포함."""
    ops.put_telemetry([0.82])
    _chat(ops, diag_db).start(_diag_task(ops))
    job = _job(diag_db)
    assert job["status"] == "done"
    jsonschema.validate(job["result"], CHAT_RESULT)
    [d] = _diagnoses(ops)
    assert job["result"]["answer"] == d["finding"] and "30527번 3번 비트" in d["finding"]
    assert d["evidence"] == job["result"]["evidence"] and d["evidence"][0]["page"] == 8
    assert d["causes"] and d["recommendations"][0]["controlRequestId"] is None


def test_new_diagnosis_without_alarms_or_values(ops, diag_db):
    _chat(ops, diag_db).start(_diag_task(ops))  # 최근 값 없음
    ops.put_telemetry([0.95], {"pf": False, "freq": False, "thd": False})
    diag_db.Table("autobridge_jobs").put_item(Item={"jobId": CHAT, "status": "queued"})
    _chat(ops, diag_db).start(_diag_task(ops))
    found = _diagnoses(ops)
    findings = sorted(d["finding"] for d in found)
    assert findings[0].startswith("최근 값이 없어") and findings[1].startswith(
        "켜진 경보가 없습니다"
    )
    assert all(d["evidence"] == [] and d["causes"] == [] for d in found)


def test_new_diagnosis_uses_agent_then_falls_back(ops, diag_db):
    ops.put_telemetry([0.82])
    calls = []
    agent = {"diagnosis": {"finding": "Agent 진단", "evidence": []}, "requestId": "cr_9"}
    _chat(ops, diag_db, lambda *a: calls.append(a) or agent).start(_diag_task(ops))
    result = _job(diag_db)["result"]
    assert (result["answer"], result["createdRequestId"]) == ("Agent 진단", "cr_9")
    assert calls[0][1]["deviceId"] == ops.device
    assert calls[0][1]["prompt"].endswith("요청: 역률 봐 줘")
    assert _diagnoses(ops) == []  # Agent가 저장(여기서는 가짜라 없음) — 코드 진단은 쓰지 않음

    def boom(*_):
        raise TimeoutError("runtime")

    for invoke in (lambda *_: {"diagnosis": None, "stop": "no_report"}, boom):
        diag_db.Table("autobridge_jobs").put_item(Item={"jobId": CHAT, "status": "queued"})
        _chat(ops, diag_db, invoke).start(_diag_task(ops, ""))
        assert _job(diag_db)["status"] == "done"
    assert len(_diagnoses(ops)) == 2  # Agent 진단이 없으면 코드 진단


def test_new_diagnosis_needs_device(ops, diag_db):
    task = _diag_task(ops).model_copy(update={"device_id": None})
    with pytest.raises(ApiError) as err:
        _chat(ops, diag_db).start(task)
    assert err.value.status == 400


def test_background_pool_is_bounded_and_failure_message_is_generic(chat_db):
    """백그라운드 작업은 정해진 수까지만 — 꽉 차면 503. 실패 기록에는 원문 오류(계정 · ARN)를 싣지 않음."""
    import threading

    gate = threading.Event()

    def slow(*_):
        gate.wait(5)
        raise RuntimeError("arn:aws:sts::123456789012:assumed-role/secret AccessDenied")

    chat = AgentChat(get_settings(), slow, dynamodb=chat_db, max_workers=1)
    chat.start(_task())
    with pytest.raises(ApiError) as err:
        chat.start(_task())
    assert (err.value.status, err.value.code) == (503, "SERVICE_BUSY")
    gate.set()
    chat.shutdown()
    job = _job(chat_db)
    assert job["status"] == "failed" and "123456789012" not in json.dumps(job["error"])
