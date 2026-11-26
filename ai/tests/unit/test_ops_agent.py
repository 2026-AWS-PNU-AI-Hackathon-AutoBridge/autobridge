"""운영 Agent — 가짜 모델(정해진 도구 호출 순서)로 진단 저장 · 제안 1건 · 상한 (moto · 가짜 인터프리터)."""

import json
import socket
import threading
import time
from collections.abc import AsyncIterator
from itertools import count
from typing import Any

import pytest
import uvicorn
from starlette.testclient import TestClient
from strands.models import Model
from tests.support import EnvSettings

from autobridge_ai.agents import ops_agent
from autobridge_ai.agents.ops_agent import MAX_TOOL_CALLS, entrypoint, run_ops
from autobridge_ai.agents.tools.ops_tools import OpsSession
from autobridge_ai.api.chat import AgentChat
from autobridge_ai.contracts.internal_models import ChatTask
from autobridge_ai.pipeline import alert
from autobridge_ai.runtime import app as runtime_app
from autobridge_ai.store.ops import OpsStore

EV = [{"page": 8, "row": None, "text": "1) Bit 3 : 역률 이상 (0 : 정상, 1 : 이상)"}]
FINDING = "역률이 0.96에서 0.82로 떨어졌고 30527번 3번 비트가 켜졌습니다."


class FakeModel(Model):
    """턴마다 정해진 도구 호출을 냅니다. 목록이 끝나면 글로 답하고 멈춥니다."""

    def __init__(self, turns, tokens=150) -> None:
        self.turns, self.tokens, self.ids = list(turns), tokens, count()

    def update_config(self, **_): ...

    def get_config(self):
        return {}

    def structured_output(self, *a, **k):  # pragma: no cover
        raise NotImplementedError

    async def stream(
        self, messages, tool_specs=None, system_prompt=None, **_
    ) -> AsyncIterator[Any]:  # 계약 StreamEvent 모양의 dict
        calls = self.turns.pop(0) if self.turns else []
        yield {"messageStart": {"role": "assistant"}}
        for name, args in calls:
            yield {
                "contentBlockStart": {
                    "start": {"toolUse": {"toolUseId": f"t{next(self.ids)}", "name": name}}
                }
            }
            yield {"contentBlockDelta": {"delta": {"toolUse": {"input": json.dumps(args)}}}}
            yield {"contentBlockStop": {}}
        if not calls:
            yield {"contentBlockDelta": {"delta": {"text": "끝"}}}
            yield {"contentBlockStop": {}}
        yield {"messageStop": {"stopReason": "tool_use" if calls else "end_turn"}}
        usage = {"inputTokens": self.tokens, "outputTokens": 0, "totalTokens": self.tokens}
        yield {"metadata": {"usage": usage, "metrics": {"latencyMs": 1}}}


TURNS = [
    [("read_live_values", {"minutes": 30})],
    [("decode_status_flags", {})],
    [("run_analysis", {"code": "print(1)", "chart": True})],
    [("lookup_profile", {})],
    [
        (
            "propose_control",
            {"point_id": "max_demand_w_reset", "reason": "r", "impact": "i", "risk": "low"},
        )
    ],
    [("report_diagnosis", {"finding": FINDING, "evidence": EV})],
    [("lookup_profile", {})],  # 진단 저장 뒤에는 부르지 않음
]


@pytest.fixture
def session(ops):
    ops.put_telemetry([0.96, 0.82])
    return OpsSession(
        ops.device, ops.profile, ops.store, interpreter=ops.Interpreter(), clock=lambda: ops.now
    )


def test_run_ops_saves_diagnosis_and_one_request(ops, session):
    r = run_ops("역률 경보", session, model=FakeModel(TURNS))
    assert r.stop == "done" and r.request_id
    assert r.diagnosis["finding"] == FINDING and r.diagnosis["suggestedRequestId"] == r.request_id
    assert r.diagnosis["chartKey"].startswith(f"diagnoses/{ops.device}/")
    assert r.to_dict()["requestId"] == r.request_id


def test_tool_limit_and_no_report(session):
    r = run_ops("x", session, model=FakeModel([[("lookup_profile", {})]] * (MAX_TOOL_CALLS + 2)))
    assert r.stop == "limit_tools" and r.diagnosis is None
    assert run_ops("x", session, model=FakeModel([])).stop == "no_report"


def test_token_limit(session):
    r = run_ops("x", session, model=FakeModel([[("lookup_profile", {})]] * 3, tokens=50_000))
    assert r.stop == "limit_tokens"


@pytest.fixture
def runtime(ops, monkeypatch):
    """설비 · 프로파일 · 최근 값을 넣고, Runtime이 가짜 모델 · 가짜 인터프리터 · moto 저장소를 쓰게 함."""
    ops.put_telemetry([0.96, 0.82])
    ops.store._table("devices").put_item(
        Item={"deviceId": ops.device, "profileId": "p1", "profileVersion": 1, "name": "PM-01"}
    )
    ops.store.s3.put_object(Bucket=ops.store.settings.bucket, Key="profiles/p1/v1/profile.json",
                            Body=json.dumps(ops.profile).encode())  # fmt: skip
    stopped = []
    fake = ops.Interpreter()
    fake.stop = lambda: stopped.append(True)
    monkeypatch.setattr(ops_agent, "OpsStore", lambda: ops.store)
    monkeypatch.setattr(ops_agent, "build_model", lambda: FakeModel(TURNS))
    monkeypatch.setattr(ops_agent, "open_interpreter", lambda region: fake)
    return stopped


def test_runtime_invocations_run_ops(ops, runtime):
    client = TestClient(runtime_app.app)
    assert client.get("/ping").status_code == 200
    out = client.post("/invocations", json={"deviceId": ops.device, "prompt": "역률 경보"}).json()
    assert out["stop"] == "done" and out["diagnosis"]["deviceId"] == ops.device
    assert out["requestId"] == out["diagnosis"]["suggestedRequestId"] and runtime == [True]
    with pytest.raises(LookupError):
        entrypoint({"deviceId": "nope", "prompt": "x"}, store=ops.store, model=FakeModel([]))


def test_build_model_reads_models_yaml(clean_env):
    cfg = ops_agent.build_model().get_config()
    assert (cfg["model_id"], cfg["max_tokens"]) == ("global.anthropic.claude-sonnet-5-5", 4096)


@pytest.fixture
def runtime_url(runtime):
    """로컬 Runtime(runtime.app, 실제 HTTP /invocations) — 모델 · 인터프리터만 가짜."""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    server = uvicorn.Server(
        uvicorn.Config(runtime_app.app, host="127.0.0.1", port=port, log_level="warning")
    )
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.01)
    yield f"http://127.0.0.1:{port}"
    server.should_exit = True
    thread.join()


def test_alert_lambda_to_runtime_saves_diagnosis(ops, runtime_url):
    """경보 Lambda → 로컬 Runtime(실제 HTTP /invocations) → 운영 Agent → autobridge_diagnoses."""
    settings = EnvSettings(ops_runtime_arn=runtime_url)
    store = OpsStore(settings, dynamodb=ops.store.db, s3=ops.store.s3)
    event = ops.store.telemetry(ops.device, 0, 1)[-1] | {"tsMs": int(time.time() * 1000)}
    assert alert.handle(event, store, ops.now) == {"notified": True, "diagnosis": "agent"}
    items = ops.store._table("diagnoses").scan()["Items"]
    # 경보 알림 1건 + Agent가 제어를 제안해 승인 대기 알림 1건 (v1.7 approval)
    kinds = sorted(n["type"] for n in ops.store._table("notifications").scan()["Items"])
    assert kinds == ["alarm", "approval"]
    traces = {i["sk"]: i for i in ops.store._table("traces").scan()["Items"]}
    assert traces["a1#0002"]["result"] == "pass" and traces["a1#0001"]["kind"] == "ai"
    # 코드 진단 · Agent 진단의 키는 각자의 처리 기록(summary)에 남음 — Agent가 진단과 끝 기록을 함께 씀
    [code] = [d for d in items if d["createdAt"] == traces["a0#0001"]["summary"]]
    [agent] = [d for d in items if d["createdAt"] == traces["a1#0002"]["summary"]]
    assert code["suggestedRequestId"] is None
    assert agent["finding"] == FINDING and agent["suggestedRequestId"]


def test_device_chat_runs_ops_runtime(ops, runtime_url):
    """I3 설비 대화 → `alert.request_diagnosis` → 로컬 Runtime → 운영 Agent → autobridge_jobs ChatResult."""
    settings = EnvSettings(ops_runtime_arn=runtime_url)
    jobs = ops.store.db.create_table(
        TableName=settings.table("jobs"), BillingMode="PAY_PER_REQUEST",
        KeySchema=[{"AttributeName": "jobId", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "jobId", "AttributeType": "S"}],
    )  # fmt: skip
    jobs.put_item(Item={"jobId": "job_chat", "type": "chat", "status": "queued"})
    chat = AgentChat(settings, alert.request_diagnosis, dynamodb=ops.store.db, background=False)
    chat.start(ChatTask(jobId="job_chat", prompt="역률이 왜 떨어졌어?", contextJobId="job_x",
                        deviceId=ops.device, screen="agent", mode=None))  # fmt: skip
    job = jobs.get_item(Key={"jobId": "job_chat"})["Item"]
    [saved] = ops.store._table("diagnoses").scan()["Items"]  # 운영 Agent가 report_diagnosis로 저장
    assert job["status"] == "done" and saved["finding"] == FINDING
    assert job["result"] == {"answer": FINDING, "evidence": EV, "agent": "ops",
                             "createdRequestId": saved["suggestedRequestId"]}  # fmt: skip


def _source_job(ops, meta_job="job_src") -> None:
    """설비 → 확정 프로파일(메타데이터 job-id) → 그 연동 작업의 doc.docKey 사슬을 만듭니다."""
    s = ops.store
    s.db.create_table(
        TableName=s.settings.table("jobs"), BillingMode="PAY_PER_REQUEST",
        KeySchema=[{"AttributeName": "jobId", "KeyType": "HASH"}],
        AttributeDefinitions=[{"AttributeName": "jobId", "AttributeType": "S"}],
    )  # fmt: skip
    s._table("jobs").put_item(Item={"jobId": "job_src", "doc": {"docKey": "doc_src"}})
    s._table("devices").put_item(Item={"deviceId": ops.device, "profileId": "p1", "profileVersion": 1})  # fmt: skip
    s.s3.put_object(Bucket=s.settings.bucket, Key="profiles/p1/v1/profile.json",
                    Body=json.dumps(ops.profile).encode(), Metadata={"job-id": meta_job})  # fmt: skip


def test_source_doc_key_follows_profile_to_integration_job(ops):
    """고장 시험 · 설비 대화는 작업에 doc가 없음 — 설비 프로파일을 만든 연동 작업의 매뉴얼을 찾음."""
    _source_job(ops)
    assert ops.store.source_doc_key(ops.device) == "doc_src"
    assert ops.store.source_doc_key("dev_nope") is None and ops.store.source_doc_key(None) is None


def test_source_doc_key_none_for_seeded_profile(ops):
    _source_job(ops, meta_job="seed")  # 로컬 시드 프로파일 — 연동 작업이 없음
    assert ops.store.source_doc_key(ops.device) is None


def test_entrypoint_reads_manual_of_profile_job(ops, monkeypatch):
    """payload에 docKey가 없으면(설비 대화) 프로파일을 만든 작업의 매뉴얼 쪽을 읽음."""
    _source_job(ops)
    ops.put_telemetry([0.96])
    bucket = ops.store.settings.bucket
    ops.store.s3.put_object(Bucket=bucket, Key="pages/doc_src/p8.txt", Body="8쪽 원문".encode())
    seen = []
    real = ops_agent.OpsSession
    monkeypatch.setattr(ops_agent, "OpsSession", lambda *a, **kw: seen.append(s := real(*a, **kw)) or s)  # fmt: skip
    model = FakeModel([[("read_manual_page", {"page": 8})]])
    entrypoint({"deviceId": ops.device, "prompt": "x"}, store=ops.store, model=model, interpreter=ops.Interpreter())  # fmt: skip
    assert seen[0].doc_key == "doc_src" and seen[0].pages == {8: "8쪽 원문"}
