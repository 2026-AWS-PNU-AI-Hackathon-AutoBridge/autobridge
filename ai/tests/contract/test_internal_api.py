"""ai-api 내부 계약 I1~I8 — examples.json 요청 → 실제 라우터(I4는 moto 확정 흐름, 나머지는 가짜 서비스)."""

import contextlib
import copy
import json
import time
import urllib.request
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import boto3
import jsonschema
import pytest
from fastapi.testclient import TestClient

from autobridge_ai.api.chat import AgentChat
from autobridge_ai.api.interpret import BedrockInterpreter, TranscribeTranscriber
from autobridge_ai.api.main import create_app
from autobridge_ai.api.services import Services
from autobridge_ai.api.wiring import GatewayIdentifier, TwinQuickTester
from autobridge_ai.contracts import internal_models as im
from autobridge_ai.settings import get_settings
from autobridge_ai.store.registry import RegistryFinalizer

pytestmark = pytest.mark.contract

TOKEN = "test-token"  # tests/conftest.py api_env
BACNET_CSV = Path(__file__).resolve().parents[1] / "fixtures/bacnet_objects.csv"


def _nullable(node):
    """OpenAPI 3.0 nullable → JSON Schema type [t, "null"]."""
    if isinstance(node, dict):
        node = {k: _nullable(v) for k, v in node.items()}
        if node.pop("nullable", False):
            node["type"] = [node["type"], "null"] if "type" in node else None
            if node["type"] is None:
                del node["type"]
        return node
    if isinstance(node, list):
        return [_nullable(v) for v in node]
    return node


@pytest.fixture(scope="module")
def spec(load_contract) -> dict:
    return load_contract("openapi.internal.json")


def check(spec: dict, name: str, body) -> None:
    schema = {"$ref": f"#/components/schemas/{name}", "components": _nullable(spec["components"])}
    jsonschema.Draft202012Validator(schema).validate(body)


def _operations(spec: dict):
    for path, methods in spec["paths"].items():
        for method, op in methods.items():
            yield path, method, op


class Bedrock:
    """Converse만 흉내 — 요청 해석 · 작업 대화 답(구조화 출력 JSON)."""

    def converse(self, **kw):
        chat = kw["outputConfig"]["textFormat"]["structure"]["jsonSchema"]["name"] == "chat_answer"
        answer = {"answer": "B상 전류는 매뉴얼에 없습니다.", "pointIds": ["curr_avg"]} if chat else {
            "wanted": ["volt_avg", "curr_avg"],
            "recommended": ["freq"],
            "question": {"questionId": "q", "text": "평균인가요?", "options": [{"value": "a", "label": "b"}]},
            "defaults": dict.fromkeys(("baud", "parity", "slaveId", "page", "text")),
            "targetBmsHint": None,
        }  # fmt: skip
        content = [{"text": json.dumps(answer)}]
        return {"output": {"message": {"content": content}}, "stopReason": "end_turn", "usage": {}}


class Gateway:
    """게이트웨이 HTTP만 흉내 — 받은 요청(주소 · 토큰 · 본문)을 남기고 /identify 답을 돌려줌."""

    def __init__(self, reply: dict) -> None:
        self.reply, self.requests = reply, []

    def urlopen(self, req, timeout):
        self.requests.append(req)
        assert req.full_url.endswith("/identify") and req.get_header("X-internal-token") == TOKEN
        return contextlib.nullcontext(SimpleNamespace(status=200, read=lambda: json.dumps(self.reply)))  # fmt: skip


def fake_services(fake: Any, local_pipeline: Any = None) -> Services:
    """서비스 여섯 칸을 모두 같은 가짜로 채운다 (Fake는 모든 Protocol 메서드를 한 번에 가짐)."""
    return Services(fake, fake, fake, fake, fake, fake, local_pipeline)


class Fake:
    """예시 응답을 돌려주는 가짜 서비스 (모든 Protocol 메서드를 한 번에)."""

    def __init__(self, examples: dict) -> None:
        self.ex, self.calls = examples, []

    def _reply(self, op: str, model, req):
        self.calls.append((op, req))
        return model.model_validate(self.ex[op]["response"]) if model else None

    def interpret(self, req):
        return self._reply("I1", im.Interpretation, req)

    def transcribe(self, req):
        return self._reply("I2", im.VoiceResult, req)

    def identify(self, req):
        return self._reply("I5", im.IdentifyResult, req)

    def quick_test(self, req):
        return self._reply("I6", im.QuickTestResult, req)

    def finalize(self, req):
        return self._reply("I4", im.FinalizeResult, req)

    def start(self, req):
        self._reply("I3" if isinstance(req, im.ChatTask) else "I7", None, req)


@pytest.fixture
def client(load_contract, review_job, api_env, monkeypatch):
    """I1~I4는 실제 서비스(AWS만 moto · 가짜 Bedrock — I3은 예시대로 deviceId 없는 작업 대화), 나머지는 가짜."""
    ddb, s3 = review_job
    examples = load_contract("examples.json")["internal"]
    fake = Fake(examples)
    services = fake_services(fake, fake)
    services.finalizer = RegistryFinalizer(dynamodb=ddb, s3=s3)
    doc, audio = examples["I1"]["request"]["docKey"], examples["I2"]["request"]["audioKey"]
    s3.upload_file(str(BACNET_CSV), "autobridge-test", f"uploads/{doc}/source.csv")
    s3.put_object(Bucket="autobridge-test", Key=f"uploads/{audio}/source.webm", Body=b"audio")
    services.interpreter = BedrockInterpreter(get_settings(), s3=s3, bedrock=Bedrock())
    text = {"results": {"transcripts": [{"transcript": examples["I2"]["response"]["text"]}]}}
    services.transcriber = TranscribeTranscriber(
        get_settings(), s3=s3, fetch=lambda uri: text, sleep=lambda s: None
    )
    chat_job = examples["I3"]["request"]["jobId"]
    ddb.Table("autobridge_jobs").put_item(Item={"jobId": chat_job, "status": "queued"})
    services.chat = AgentChat(get_settings(), dynamodb=ddb, bedrock=Bedrock(), background=False)
    # I5: 게이트웨이 HTTP(/identify)만 가짜 — 응답 변환 · 등록부 비교(moto)는 실제
    gateway = {k: examples["I5"]["response"][k] for k in ("vendor", "model", "version", "method")}
    monkeypatch.setattr(urllib.request, "urlopen", Gateway(gateway).urlopen)
    services.identifier = GatewayIdentifier(get_settings(), ddb.Table("autobridge_registry"))
    services.quick_tester = TwinQuickTester(get_settings(), s3)  # I6: 시험장(가상 미터) 실제로
    return TestClient(create_app(services), raise_server_exceptions=False), fake


def test_every_operation_matches_contract(spec, load_contract, client, review_job):
    http, fake = client
    examples = load_contract("examples.json")["internal"]
    seen, answers = set(), {}
    for path, method, op in _operations(spec):
        oid = op["operationId"]
        status, response = next(iter(op["responses"].items()))
        started = time.monotonic()
        res = http.request(
            method.upper(),
            path,
            json=copy.deepcopy(examples[oid].get("request")),
            headers={"X-Internal-Token": TOKEN, "X-Request-Id": f"rid-{oid}"},
        )
        assert res.status_code == int(status), f"{oid} {res.status_code} {res.text}"
        assert time.monotonic() - started < 20, f"{oid} 서버 제한 시간(20초) 넘김"
        assert res.headers["X-Request-Id"] == f"rid-{oid}"
        if content := response.get("content"):
            assert res.headers["content-type"].startswith("application/json")
            name = content["application/json"]["schema"]["$ref"].rsplit("/", 1)[-1]
            check(spec, name, res.json())
            answers[oid] = res.json()
        else:
            assert res.content == b"", f"{oid}는 본문 없음"
        seen.add(oid)
    assert seen == {f"I{i}" for i in range(1, 9)}
    assert {op for op, _ in fake.calls} == {"I7"}
    assert answers["I5"]["candidates"] == [{"profileId": "prof_lselectric_gimac1000", "version": 1, "score": 1.0}]  # fmt: skip
    assert answers["I6"] == {"passed": 24, "total": 24, "failed": []}  # I4가 확정한 v1을 시험장에서
    chat = review_job[0].Table("autobridge_jobs").get_item(Key={"jobId": examples["I3"]["request"]["jobId"]})  # fmt: skip
    assert chat["Item"]["status"] == "done" and chat["Item"]["result"]["agent"] == "repair"


def test_i4_result_is_registry_version(spec, load_contract, client, review_job):
    http, _ = client
    req = load_contract("examples.json")["internal"]["I4"]["request"]
    res = http.post("/v1/profiles/finalize", json=req, headers={"X-Internal-Token": TOKEN})
    assert res.json()["s3Key"] == "profiles/prof_lselectric_gimac1000/v1/profile.json"
    ddb, _ = review_job
    item = ddb.Table("autobridge_registry").get_item(
        Key={"profileId": "prof_lselectric_gimac1000", "version": 1}
    )["Item"]
    assert set(item) == {
        *("profileId", "version", "createdAt", "createdBy", "reason", "pointsCount"),
        *("vendor", "model", "docVersion", "s3Key", "docHash"),
    }
    # 저장값 형식 — 키는 dynamodb-tables.json, 칸은 공개 계약 ProfileVersion(ProfileDetail.versions) +
    # ProfileDetail의 vendor · model · docVersion + 글자 s3Key · docHash (data-model 칸 소유)
    table = next(t for t in load_contract("dynamodb-tables.json")["tables"] if t["name"] == "autobridge_registry")  # fmt: skip
    raw = boto3.client("dynamodb", region_name="ap-northeast-2").get_item(TableName=table["name"], Key={"profileId": {"S": item["profileId"]}, "version": {"N": "1"}})["Item"]  # fmt: skip
    assert all(set(raw[k]) == {kind} for k, kind in table["keyTypes"].items())
    detail = load_contract("openapi.public.json")["components"]["schemas"]["ProfileDetail"]
    props = {k: detail["properties"][k] for k in ("profileId", "vendor", "model", "docVersion")}
    props |= detail["properties"]["versions"]["items"]["properties"]
    props |= {"s3Key": {"type": "string"}, "docHash": {"type": "string"}}
    schema = {"type": "object", "required": sorted(props), "properties": props, "additionalProperties": False}  # fmt: skip
    value = json.loads(json.dumps(item, default=lambda d: int(d) if d % 1 == 0 else float(d)))
    jsonschema.Draft202012Validator(schema, format_checker=jsonschema.FormatChecker()).validate(
        value
    )
    assert datetime.fromisoformat(value["createdAt"]).utcoffset().total_seconds() == 0  # UTC
    doc = json.loads(review_job[1].get_object(Bucket="autobridge-test", Key=value["s3Key"])["Body"].read())  # fmt: skip
    assert value["pointsCount"] == len(doc["points"])  # 확정 프로파일의 포인트 수


def test_i7_reaches_local_runner(spec, load_contract, review_job):
    """I7 → LocalRunner(build_services의 로컬 연결) → 실행기가 받은 요청 = PipelineInput, 실행 끝은 StepOutput.
    실행기는 스레드 대신 그 자리에서 run_pipeline(스모크 dryRun — 읽기만)."""
    from autobridge_ai.api.wiring import LocalRunner
    from autobridge_ai.pipeline.local_runner import run_pipeline

    examples = load_contract("examples.json")["internal"]
    got, outs = [], []

    def start_pipeline(req: dict) -> None:
        got.append(req)
        outs.append(run_pipeline({**req, "dryRun": True}))

    runner = LocalRunner(SimpleNamespace(start_pipeline=start_pipeline))
    services = fake_services(Fake(examples), runner)
    http = TestClient(create_app(services), raise_server_exceptions=False)
    req = examples["I7"]["request"]
    res = http.post("/v1/local/pipeline", json=req, headers={"X-Internal-Token": TOKEN})
    assert (res.status_code, res.content) == (202, b"")
    assert got == [req]
    root = load_contract("messages.schema.json")
    for name, body in (("PipelineInput", {"deviceId": None, **got[0]}), ("StepOutput", outs[0])):
        ref = {"$schema": root["$schema"], "$defs": root["$defs"], "$ref": f"#/$defs/{name}"}
        jsonschema.Draft202012Validator(ref).validate(body)
    assert outs[0]["jobId"] == req["jobId"] and outs[0]["ok"] is True


def test_errors_are_problems(spec, client):
    """토큰 없음 · 틀림 → 401, 틀린 요청 → 400, 없는 경로 → 404. 모두 Problem 모양."""
    http, _ = client
    cases = [
        ("POST", path, {}, None, 401)
        for path, method, op in _operations(spec)
        if op.get("security") and method == "post"
    ]
    cases += [
        (
            "POST",
            "/v1/interpret",
            {"X-Internal-Token": "wrong"},
            {"docKey": "d", "request": "r"},
            401,
        ),
        ("POST", "/v1/interpret", {"X-Internal-Token": TOKEN}, {"docKey": "d"}, 400),
        ("GET", "/v1/nothing", {"X-Internal-Token": TOKEN}, None, 404),
    ]
    for method, path, headers, body, status in cases:
        res = http.request(method, path, headers=headers, json=body)
        assert res.status_code == status, f"{path} {res.text}"
        assert res.headers["content-type"] == "application/problem+json"
        check(spec, "Problem", res.json())
        assert res.json()["instance"] == path


def test_health_needs_no_token(spec, client):
    http, _ = client
    res = http.get("/health")
    assert res.status_code == 200
    check(spec, "Health", res.json())
