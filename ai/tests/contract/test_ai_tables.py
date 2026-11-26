"""AI가 쓰는 테이블 항목 — 실제 코드가 쓴 항목의 키 · GSI 키 · ttl 형식(S · N)이 dynamodb-tables.json과 같음.

파이프라인(jobs · job_points · job_logs)과 수리 Runtime 훅(traces)은 계약 정의 그대로 만든 표(moto, GSI · ttl 포함)에 쓰고,
운영 Agent · 경보 Lambda(control_requests · audit · blocked · diagnoses · notifications · traces)는
test_ops_contract와 같은 ops fixture로 씁니다. 항목 칸의 스키마는 test_ops_contract · test_job_points가 봅니다.
"""

import json
from types import SimpleNamespace
from typing import Any

import boto3
import jsonschema
import pytest
from boto3.dynamodb.types import TypeDeserializer
from moto import mock_aws
from tests.support import ddb_resource

from autobridge_ai.agents.repair_agent import span
from autobridge_ai.agents.tools.ops_tools import OpsSession
from autobridge_ai.pipeline import alert
from autobridge_ai.pipeline.local_runner import run_pipeline
from autobridge_ai.runtime.app import RepairRequest
from autobridge_ai.settings import get_settings
from autobridge_ai.store.dynamodb import FIRST_REVIEW_STATUS, add_job_log, put_traces
from autobridge_ai.store.ops import plain

pytestmark = pytest.mark.contract

JOB = "job_01JD3R0A2B3C4D5E6F7G8H9J0K"
KEEP = {"volt_avg", "curr_avg", "power_active_total", "energy_active_import"}  # 시험 시간 줄임
PIPELINE_TABLES = ("jobs", "job_points", "traces", "job_logs")
# job_points에서 Point가 아닌 칸: 키 jobId · 처음 reviewStatus · 두 번 읽기 · 근거 쪽 이미지 (data-model 칸 소유)
JOB_POINT_TABLE_ONLY = {"jobId", "reviewStatus", "codeRead", "aiRead", "pageImageKey"}


@pytest.fixture(scope="module")
def specs(load_contract) -> dict[str, dict]:
    return {t["name"]: t for t in load_contract("dynamodb-tables.json")["tables"]}


@pytest.fixture(scope="module")
def public_schemas(load_contract) -> dict[str, Any]:
    """공개 API 스키마 (OpenAPI 3.0 nullable → JSON Schema)."""
    return _nullable(load_contract("openapi.public.json")["components"]["schemas"])


def _nullable(node: Any) -> Any:
    if isinstance(node, dict):
        out = {k: _nullable(v) for k, v in node.items() if k != "nullable"}
        if node.get("nullable") and "type" in node:
            out["type"] = [node["type"], "null"]
        return out
    return [_nullable(v) for v in node] if isinstance(node, list) else node


def assert_key_types(client, spec: dict, *, min_items: int = 1) -> list[dict]:
    """표의 모든 항목(형식 표시 그대로): 키는 있고, 키 · GSI 키 칸은 계약 형식, ttl은 ttl 표에만 N으로."""
    raw = client.scan(TableName=spec["name"])["Items"]
    assert len(raw) >= min_items, f"{spec['name']} 항목 없음"
    keys = [spec["partitionKey"], spec["sortKey"]]
    for item in raw:
        assert all(k in item for k in keys if k), f"{spec['name']} 키 없음: {item}"
        for attr, kind in spec["keyTypes"].items():
            if attr in item:
                assert set(item[attr]) == {kind}, f"{spec['name']}.{attr} 형식 {set(item[attr])}"
        if spec["ttlAttribute"]:
            assert set(item[spec["ttlAttribute"]]) == {"N"}, f"{spec['name']} ttl"
        else:
            assert "ttl" not in item, f"{spec['name']}는 ttl 표가 아님"
    return raw


@pytest.fixture
def pipeline_aws(clean_env, specs, make_table, gimac_profile):
    """계약 정의 그대로의 파이프라인 표 · 버킷, Spring이 만든 고장 시험 작업(site 포함) · 초안."""
    for key in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"):
        clean_env.setenv(key, "testing")
    get_settings.cache_clear()
    s = get_settings()
    with mock_aws():
        ddb = ddb_resource(region_name=s.aws_region)
        for name in PIPELINE_TABLES:
            make_table(ddb, specs[s.table(name)])
        s3 = boto3.client("s3", region_name=s.aws_region)
        s3.create_bucket(Bucket=s.bucket, CreateBucketConfiguration={"LocationConstraint": s.aws_region})  # fmt: skip
        gimac_profile["points"] = [p for p in gimac_profile["points"] if p["pointId"] in KEEP]
        draft = "jobs/job_0/profile.draft.json"
        s3.put_object(Bucket=s.bucket, Key=draft, Body=json.dumps(gimac_profile))
        job = {"jobId": JOB, "site": s.site, "type": "fault_test", "status": "queued"}
        job |= {"draftKey": draft, "reviewLeft": 0}  # Spring이 만든 고장 시험 작업
        ddb.Table(s.table("jobs")).put_item(Item=job)
        yield ddb, s3, s, job
    get_settings.cache_clear()


CHANGE = {"pointId": "volt_avg", "field": "wordOrder", "before": "CDAB", "after": "ABCD"}
PATCH = {"path": "points[*].source.wordOrder", "before": "CDAB", "after": "ABCD"}


def _unswap(payload: dict) -> dict:
    """가짜 수리 Runtime: 순서를 ABCD로 되돌린 초안(답은 runtime/app.py handle 모양). Span은 Runtime 훅처럼
    repair_agent.span으로 만들어 한 줄씩 put_traces (Repair Lambda는 traces를 쓰지 않음)."""
    RepairRequest.model_validate(payload)
    job_id, attempt, profile = payload["jobId"], payload["attempt"], payload["profile"]
    for p in profile["points"]:
        p["source"]["wordOrder"] = "ABCD"
    test = SimpleNamespace(passed=24, items=[None] * 24, ok=True)
    spans = [
        span(1, "run_twin_test", 0, 0.1, 0, "0/24", None, "truth"),
        span(2, "patch_profile", 0.1, 0.1, 150, "근거대로", None, "truth") | {"patch": PATCH},
        span(3, "run_twin_test", 0.2, 0.1, 0, "24/24", test, "truth"),
    ]
    for item in spans:
        put_traces(job_id, attempt, [item], {})  # runtime.handle의 record 훅과 같은 호출
    return {"jobId": job_id, "attempt": attempt, "passed": True, "stop": "done", "failure": "truth",
            "patch": PATCH, "evidence": None, "retest": {"passed": 24, "total": 24},
            "changes": [CHANGE], "profile": profile}  # fmt: skip


def test_pipeline_items_match_table_contract(pipeline_aws, specs, load_contract, public_schemas, job_contract):  # fmt: skip
    """고장 시험(twin_test → 수리 1번 → done)이 쓴 jobs(repair.history 포함) · job_points, 수리 Runtime
    훅이 쓴 traces, job_logs 한 줄."""
    ddb, s3, s, spring_job = pipeline_aws
    req = {"jobId": JOB, "entry": "twin_test", "fault": {"type": "word_swap"}}
    assert run_pipeline(req, repair=_unswap)["passed"] is True
    add_job_log(JOB, "parse", "info", "쪽 묶음 1/1", table=ddb.Table(s.table("job_logs")))
    client = boto3.client("dynamodb", region_name=s.aws_region)  # 형식 표시(S · N) 그대로
    [job] = assert_key_types(client, specs[s.table("jobs")])
    # GSI 키 site는 Spring 값 그대로
    assert (job["status"], job["site"]) == ({"S": "done"}, {"S": s.site})
    # repair = 계약 Job.repair 칸 + AI 칸 history(답의 changes를 쌓음)
    repair = plain(TypeDeserializer().deserialize(job["repair"]))
    contract_repair = public_schemas["Job"]["properties"]["repair"]
    jsonschema.validate({k: repair[k] for k in contract_repair["required"]}, contract_repair)
    assert set(repair) == {*contract_repair["required"], "history"}
    assert repair["history"] == [CHANGE] and set(job["repair"]["M"]["history"]) == {"L"}
    # 저장된 항목 전체: AI 진행 칸 = 공개 Job 속성 스키마, Spring 칸은 그대로, 그 밖의 칸 없음
    ai = {"status", "step", "updatedAt", "elapsedS", "result", "repair"}  # 고장 시험이 쓰는 칸
    job_contract.job(plain(TypeDeserializer().deserialize({"M": job})), spring_job, ai)
    points = assert_key_types(client, specs[s.table("job_points")], min_items=len(KEEP))
    assert {p["reviewStatus"]["S"] for p in points} == {FIRST_REVIEW_STATUS}
    root = load_contract("messages.schema.json")
    ref = "#/$defs/ProfileDoc/properties/points/items"
    point_schema = {"$schema": root["$schema"], "$defs": root["$defs"], "$ref": ref}
    point_props = set(root["$defs"]["ProfileDoc"]["properties"]["points"]["items"]["properties"])
    for raw in points:  # 저장된 AI 포인트 칸(표 전용 칸을 뺀 것) = 계약 Point 그대로
        item = plain(TypeDeserializer().deserialize({"M": raw}))
        point = {k: v for k, v in item.items() if k not in JOB_POINT_TABLE_ONLY}
        jsonschema.Draft202012Validator(point_schema).validate(point)
        assert set(point) == point_props, item["pointId"]
    traces = assert_key_types(client, specs[s.table("traces")], min_items=3)
    assert [t["sk"]["S"] for t in traces] == ["a1#0001", "a1#0002", "a1#0003"]
    assert all(t["attempt"] == {"N": "1"} for t in traces)
    span_schema = public_schemas["Trace"]["properties"]["attempts"]["items"]["properties"]["spans"]["items"]  # fmt: skip
    for t in traces:  # 줄마다 계약 Span 칸 (+ failure · evidence · patch · retest · attempt)
        jsonschema.validate(plain(TypeDeserializer().deserialize({"M": t})), span_schema)
    [log] = assert_key_types(client, specs[s.table("job_logs")])
    assert log["seq"] == {"S": "0001"}
    job_contract.log(plain(TypeDeserializer().deserialize({"M": log})))  # = Job.logs 한 줄, ts UTC
    # 파이프라인이 만든 초안 = ProfileDoc (계약 밖 칸 없음)
    draft = json.loads(s3.get_object(Bucket=s.bucket, Key=job["draftKey"]["S"])["Body"].read())
    schema = {"$schema": root["$schema"], "$defs": root["$defs"], "$ref": "#/$defs/ProfileDoc"}
    jsonschema.Draft202012Validator(schema).validate(draft)
    assert set(draft) == set(root["$defs"]["ProfileDoc"]["properties"])


def test_ops_items_match_table_contract(ops, specs):
    """운영 Agent(제안 · 막음 · 진단) · 경보 Lambda(알림 · 처리 기록)가 쓴 항목의 키 · GSI 키 · ttl."""
    ops.put_telemetry([0.96, 0.82])
    s = OpsSession(ops.device, ops.profile, ops.store, clock=lambda: ops.now)
    s.decode_status_flags()  # 진단 근거는 읽은 경보 비트 설명에서만
    assert s.propose_control("max_demand_w_reset", "월 점검", "최대 수요전력만 0", "low")["ok"]
    assert not s.propose_control("wh_reset", "x", "x", "high")["ok"]
    ev = [{"page": 8, "row": None, "text": "1) Bit 3 : 역률 이상 (0 : 정상, 1 : 이상)"}]
    assert s.report_diagnosis("역률 경보가 켜졌습니다.", ev)["ok"]
    assert alert.handle(ops.store.telemetry(ops.device, 0, 2)[-1], ops.store, ops.now)["notified"]
    settings = ops.store.settings
    client = boto3.client("dynamodb", region_name=settings.aws_region)
    for name in ("control_requests", "audit", "blocked", "diagnoses", "notifications", "traces"):
        assert_key_types(client, specs[settings.table(name)])
    [req] = client.scan(TableName=settings.table("control_requests"))["Items"]
    assert set(req["deviceId"]) == set(req["createdAt"]) == {"S"}  # byDevice GSI 키


def test_results_items_match_table_contract(aws_settings, specs, make_table, public_schemas, core_profile, fast_twin):  # fmt: skip
    """측정(poe measure --write)이 쓴 autobridge_tests, 정기 시험이 쓴 autobridge_regression — 키 · ttl 형식,
    regression 한 줄 = 계약 RegressionRun 칸 + 키 site · ttl."""
    from datetime import UTC, datetime

    from autobridge_ai.evaluation import measure as m
    from autobridge_ai.evaluation.dry_run import predict_dry_run
    from autobridge_ai.store.results import put_summary
    from autobridge_ai.twin.regression import handle_regression

    s = aws_settings
    ddb = ddb_resource(region_name=s.aws_region)
    tests_tbl = make_table(ddb, specs[s.table("tests")])
    regression_tbl = make_table(ddb, specs[s.table("regression")])
    summary = m.measure(core_profile, gold=m.FIXTURE_GOLD, split="dev", predict=predict_dry_run)
    written = put_summary(summary, tbl=tests_tbl)
    now = datetime(2026, 11, 21, 6, 0, tzinfo=UTC)
    handle_regression({"entry": "regression"}, load_profiles=lambda: [("gimac1000", 1, core_profile)],
                      tbl=regression_tbl, now=now)  # fmt: skip

    client = boto3.client("dynamodb", region_name=s.aws_region)
    rows = assert_key_types(client, specs[s.table("tests")], min_items=len(written))
    assert {r["metric"]["S"] for r in rows} == set(written) == set(summary) - {"scope"}
    assert all(set(r) == {"scope", "metric", r["metric"]["S"]} for r in rows)  # 칸 하나씩
    props = public_schemas["TestSummary"]["properties"]
    for r in rows:  # 저장된 값(역직렬화)이 TestSummary의 그 칸 스키마 그대로이고 측정 결과와 같음
        metric = r["metric"]["S"]
        value = plain(TypeDeserializer().deserialize(r[metric]))
        jsonschema.Draft202012Validator(props[metric]).validate(value)
        assert value == summary[metric], metric
    [run] = assert_key_types(client, specs[s.table("regression")])
    item = plain(TypeDeserializer().deserialize({"M": run}))
    schema = public_schemas["Regression"]["properties"]["runs"]["items"]
    body = {k: v for k, v in item.items() if k not in {"site", "ttl"}}
    jsonschema.Draft202012Validator(schema, format_checker=jsonschema.FormatChecker()).validate(
        body
    )
    assert set(body) == set(schema["required"]) and item["site"] == s.site
