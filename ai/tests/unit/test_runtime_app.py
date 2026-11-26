"""runtime/app.py — /ping · /invocations, S3 쪽 글자 읽기 · autobridge_traces 기록 (moto)."""

import pytest
from pydantic import ValidationError
from starlette.testclient import TestClient

from autobridge_ai.agents.repair_agent import AttemptResult, carry
from autobridge_ai.runtime import app as runtime
from autobridge_ai.settings import get_settings
from autobridge_ai.store.s3 import page_key
from autobridge_ai.twin.faults import inject
from autobridge_ai.twin.run_twin_test import TwinTestResult

DOC = "doc_gimac"


@pytest.fixture
def db(aws, repair_pages):
    """moto 버킷에 쪽 글자를 올리고 DynamoDB 클라이언트를 줌."""
    s3, db = aws
    for n, text in repair_pages.items():
        s3.put_object(Bucket=get_settings().bucket, Key=page_key(DOC, n, "txt"), Body=text.encode())
    return db


def test_repair_invocation_writes_traces(db, gimac_profile, fake_model, fix_turns):
    payload = {"jobId": "job-1", "attempt": 1, "docKey": DOC,
               "profile": inject(gimac_profile, "word_swap")}  # fmt: skip
    out = runtime.handle(payload, model=fake_model(fix_turns["word_swap"]))
    assert out["passed"] and out["retest"] == {"passed": 24, "total": 24}
    assert out["patch"]["path"] == "points[*].source.wordOrder"
    assert set(out["usage"]) == {"input", "output"} and out["usage"]["input"] > 0
    items = db.query(
        TableName="autobridge_traces",
        KeyConditionExpression="jobId = :j",
        ExpressionAttributeValues={":j": {"S": "job-1"}},
    )["Items"]
    assert [i["sk"]["S"] for i in items] == ["a1#0001", "a1#0002", "a1#0003", "a1#0004"]
    assert items[0]["attempt"]["N"] == "1" and "pending" not in out
    assert [i["tool"]["S"] for i in items] == ["run_twin_test", "read_manual_page", "patch_profile", "run_twin_test"]  # fmt: skip
    assert items[0]["result"]["S"] == "fail" and items[3]["result"]["S"] == "pass"
    assert items[2]["patch"]["M"]["after"]["S"] == "ABCD" and items[1]["patch"] == {"NULL": True}
    assert (
        items[2]["summary"]["S"] == "근거대로"
    )  # 받아들인 patch의 Span 요약 = 수정 이유 (경로 · 값은 patch)
    assert items[3]["retest"]["M"]["passed"]["N"] == "24" and "ttl" in items[0]
    with pytest.raises(Exception, match="attempt"):
        runtime.handle(payload | {"attempt": 4})


def test_doc_key_null_and_request_shape(db, gimac_profile, fake_model, fix_turns):
    """docKey가 null(doc 없는 작업)이어도 끝까지 — 근거를 못 읽어 실패. failure · pending 칸은 거절."""
    payload = {"jobId": "job-3", "attempt": 1, "docKey": None, "profile": inject(gimac_profile, "word_swap")}  # fmt: skip
    out = runtime.handle(payload, model=fake_model(fix_turns["word_swap"]))
    assert out["passed"] is False and out["patch"] is None
    first = db.get_item(TableName="autobridge_traces", Key={"jobId": {"S": "job-3"}, "sk": {"S": "a1#0001"}})  # fmt: skip
    assert first["Item"]["tool"]["S"] == "run_twin_test"
    for extra in ({"failure": "truth"}, {"pending": None}):
        with pytest.raises(ValidationError):
            runtime.RepairRequest.model_validate(payload | extra)


def test_carry_takes_over_patch_without_retest():
    """로컬 repair()의 이어받기: 앞 시도 patch가 재시험 없이 끝나고 이번이 no_fault면 patch · 근거 · retest를 채움."""
    patch, evidence = {"path": "points[*].source.wordOrder", "before": "CDAB", "after": "ABCD"}, {"page": 6, "row": None, "text": "SWAP"}  # fmt: skip
    prev = AttemptResult(1, False, {}, "x", patch=patch, evidence=evidence)
    pending = carry(prev, None)
    span = {"retest": {"passed": 24, "total": 24}}
    now = AttemptResult(
        2, True, {}, "24항목 통과", [span], stop="no_fault", last_test=TwinTestResult()
    )
    assert carry(now, pending) is None
    assert (now.patch, now.evidence, now.retest) == (patch, evidence, span["retest"])


def test_ping_and_invocations(monkeypatch):
    monkeypatch.setattr(runtime, "handle", lambda payload: {"jobId": payload["jobId"]})
    client = TestClient(runtime.app)
    assert client.get("/ping").json()["status"] == "Healthy"
    assert client.post("/invocations", json={"jobId": "j"}).json() == {"jobId": "j"}


def test_one_image_routes_repair_and_ops(monkeypatch):
    """이미지 하나에 Runtime 2개 — jobId가 있으면 수리, 없으면 운영 Agent."""
    monkeypatch.setattr(runtime, "handle", lambda payload: {"agent": "repair"})
    monkeypatch.setattr(runtime.ops_agent, "entrypoint", lambda payload: {"agent": "ops"})
    client = TestClient(runtime.app)
    assert client.post("/invocations", json={"jobId": "j", "attempt": 1}).json() == {
        "agent": "repair"
    }
    assert client.post("/invocations", json={"deviceId": "d", "prompt": "p"}).json() == {
        "agent": "ops"
    }


def test_same_repair_called_again_overwrites_traces(db):
    """호출 쪽 재시도로 같은 수리(jobId · attempt)가 다시 와도 실패하지 않음 — 늦게 시작한 실행이 Span을 덮고,
    앞 실행은 뒤 실행이 쓴 줄에서 조건에 걸려 멈춘다."""
    from botocore.exceptions import ClientError

    from autobridge_ai.store.dynamodb import put_traces

    span = {"seq": 1, "tool": "run_twin_test", "summary": "앞 실행"}
    assert put_traces("job-9", 1, [span], {}, run_ms=1000) == 1
    put_traces("job-9", 1, [span | {"summary": "뒤 실행"}], {}, run_ms=2000)
    with pytest.raises(ClientError, match="ConditionalCheckFailed"):
        put_traces("job-9", 1, [span | {"summary": "앞 실행의 늦은 기록"}], {}, run_ms=1000)
    item = db.get_item(TableName="autobridge_traces", Key={"jobId": {"S": "job-9"}, "sk": {"S": "a1#0001"}})  # fmt: skip
    assert item["Item"]["summary"]["S"] == "뒤 실행"
