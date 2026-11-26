"""단계를 차례로 부르는 흐름 — 로컬 실행기(I7)로 A4 → review · 수리 · needs_human · 실패 경로."""

import json

import boto3
import jsonschema
import pytest
from tests.support import ddb_resource
from tests.unit.pipeline.support import (
    CHANGE,
    PICK,
    metrics,
    put_job,
    reports,
    unswap,
)

from autobridge_ai.pipeline import handlers as h
from autobridge_ai.pipeline.local_runner import run_pipeline
from autobridge_ai.runtime.app import RepairRequest
from autobridge_ai.store.dynamodb import get_job, jobs_table
from autobridge_ai.store.s3 import get_json, job_key


def test_failed_twin_test_is_repaired_then_review(aws, bedrock):
    put_job()
    req = {"jobId": "job_1", "entry": "full", "fault": {"type": "word_swap"}}
    seen: list[dict] = []
    out = run_pipeline(req, bedrock=bedrock, repair=lambda p: seen.append(p) or unswap(p))
    assert (out["passed"], out["attempt"]) == (True, 1)
    job = get_job("job_1")
    assert job["status"] == "review"
    assert {k: job["repair"][k] for k in ("attempt", "max", "state")} == {"attempt": 1, "max": 3, "state": "passed"}  # fmt: skip
    assert job["repair"]["history"] == [CHANGE]
    assert seen[0]["docKey"] == "doc_1" and "failure" not in seen[0]
    # 수리 Agent가 쓴 토큰도 작업 tokens에 더함 (읽기 · 표준화 토큰 + 수리 7000 · 900)
    assert job["tokens"]["input"] >= 7000 and job["tokens"]["output"] >= 900
    # D1: 고장을 넣은 첫 시험(실패)이 아니라 수리 뒤 재시험 결과가 scope {jobId} · all에 남음
    tests = metrics()
    assert tests[("job_1", "tests")] == tests[("all", "tests")] == {"passed": 24, "total": 24}
    assert tests[("job_1", "measured")] is tests[("all", "measured")] is True
    assert "fail" not in {s["result"] for s in tests[("all", "scenarios")]}  # pass · site_check
    assert (
        boto3.client("dynamodb").scan(TableName="autobridge_traces")["Count"] == 0
    )  # Lambda는 traces를 쓰지 않음


def test_three_failed_repairs_need_human(aws, bedrock):
    put_job()
    req = {"jobId": "job_1", "entry": "full", "fault": {"type": "word_swap"}}
    seen: list[dict] = []

    def agent(payload):  # 고치지 못하고 시도마다 changes 1개
        RepairRequest.model_validate(payload)
        seen.append(payload)
        a = payload["attempt"]
        return {
            "changes": [{"pointId": "volt_avg", "field": "address", "before": a - 1, "after": a}]
        }

    out = run_pipeline(req, bedrock=bedrock, repair=agent)
    assert (out["passed"], out["attempt"]) == (False, 3)
    assert [len(p["history"]) for p in seen] == [0, 1, 2]
    job = get_job("job_1")
    assert job["status"] == "needs_human" and job["repair"]["state"] == "gave_up"
    assert [r["result"] for r in reports()] == ["fail", "fail"]  # needs_human도 보고서 (fail)


def test_finish_writes_report_and_overwrites(aws, bedrock):
    """D1 보고서(계약 v1.6): finish가 scope all · {jobId} 두 곳에 report#{jobId}로 — 다시 쓰면 덮어씀."""
    put_job(device={"name": "PM-01", "site": "main", "floor": "3F", "deviceId": None})
    run_pipeline({"jobId": "job_1", "entry": "full", "fault": None}, bedrock=bedrock)
    items = ddb_resource().Table("autobridge_tests").scan()["Items"]
    rows = [i for i in items if i["metric"].startswith("report#")]
    assert sorted((i["scope"], i["metric"]) for i in rows) == [("all", "report#job_1"), ("job_1", "report#job_1")]  # fmt: skip
    first = reports()[0]
    assert (first["jobId"], first["deviceName"], first["result"], first["evidenceUrl"]) == ("job_1", "PM-01", "pass", None)  # fmt: skip
    assert first["checkedAt"].endswith("Z") and len(first["checkedAt"]) == 24
    jobs_table().update_item(Key={"jobId": "job_1"}, UpdateExpression="SET #s = :r",
                             ExpressionAttributeNames={"#s": "status"}, ExpressionAttributeValues={":r": "repairing"})  # fmt: skip
    h.finish({"jobId": "job_1", "passed": False, "attempt": 3})
    assert len(reports()) == 2 and {r["result"] for r in reports()} == {"fail"}


def test_report_failure_does_not_fail_job(aws, bedrock):
    boto3.client("dynamodb").delete_table(TableName="autobridge_tests")
    put_job()
    out = run_pipeline({"jobId": "job_1", "entry": "full", "fault": None}, bedrock=bedrock)
    assert out["ok"] and get_job("job_1")["status"] == "review"


def test_error_goes_to_fail(aws, bedrock):
    put_job(doc={"docKey": "doc_9", "fileName": "none.pdf", "docType": "pdf"})
    out = run_pipeline({"jobId": "job_1", "entry": "full", "fault": None}, bedrock=bedrock)
    assert out["ok"] is False
    assert reports() == []  # Catch(fail) 단계는 보고서를 쓰지 않음
    job = get_job("job_1")
    assert job["status"] == "failed" and job["error"]["code"] == "FileNotFoundError"
    assert "uploads/doc_9/source.pdf" in job["error"]["message"]
    assert run_pipeline({"jobId": "job_x", "entry": "regression", "fault": None})["ok"] is False


def test_error_while_repairing_needs_human(aws, bedrock):
    """수리 중 오류: 전이표에 repairing → failed가 없어 needs_human + error."""
    put_job()
    req = {"jobId": "job_1", "entry": "full", "fault": {"type": "word_swap"}}

    def broken_agent(payload: dict) -> dict:
        raise ZeroDivisionError

    assert run_pipeline(req, bedrock=bedrock, repair=broken_agent)["ok"] is False
    job = get_job("job_1")
    assert (job["status"], job["error"]["code"], job["repair"]["state"]) == ("needs_human", "ZeroDivisionError", "gave_up")  # fmt: skip


def unswap_bad_evidence(payload):
    """가짜 수리 Agent: 순서를 되돌리고 curr_avg의 근거를 문서에 없는 글로 — 수리 뒤 Validate가 review로."""
    out = unswap(payload)
    for p in out["profile"]["points"]:
        if p["pointId"] == "curr_avg":
            p["evidence"]["text"] = "문서에 없는 근거"
            p["confidence"] = "high"
    return out


def test_review_after_repair_reaches_draft_and_job_points(aws, bedrock):
    put_job()
    req = {"jobId": "job_1", "entry": "full", "fault": {"type": "word_swap"}}
    assert run_pipeline(req, bedrock=bedrock, repair=unswap_bad_evidence)["passed"] is True
    draft = {p["pointId"]: p for p in get_json(get_job("job_1")["draftKey"])["points"]}
    item = ddb_resource().Table("autobridge_job_points").get_item(Key={"jobId": "job_1", "pointId": "curr_avg"})["Item"]  # fmt: skip
    assert draft["curr_avg"]["confidence"] == item["confidence"] == "review"
    assert draft["curr_avg"]["evidence"]["text"] == item["evidence"]["text"] == "문서에 없는 근거"


def test_fault_must_be_object_or_null(aws, bedrock):
    """계약 PipelineInput.fault는 객체 또는 null — 글자 · type 없는 객체는 거절 (Lambda · I7 모두)."""
    put_job()
    for fault in ("word_swap", {}):
        with pytest.raises(ValueError):  # pydantic ValidationError도 ValueError
            run_pipeline({"jobId": "job_1", "entry": "full", "fault": fault}, bedrock=bedrock)
        with pytest.raises(ValueError, match="fault"):
            h.twintest({"jobId": "job_1", "entry": "twin_test", "fault": fault, "deviceId": None})
    assert get_job("job_1")["status"] == "queued"  # 작업은 건드리지 않음


@pytest.mark.contract
def test_fail_gets_message_and_catch_error_apart(aws, bedrock, load_contract, monkeypatch):
    """실패 경로: Fail 입력은 {message: 계약 칸만, error: Catch {Error, Cause}}이고 오류가 작업에 저장됨."""
    defs = load_contract("messages.schema.json")["$defs"]
    allowed = set(defs["PipelineInput"]["properties"]) | set(defs["StepOutput"]["properties"])
    real, got = h.fail, []
    monkeypatch.setattr(h, "fail", lambda event, context=None: got.append(event) or real(event))
    put_job(doc={"docKey": "doc_9", "fileName": "none.pdf", "docType": "pdf"})
    run_pipeline({"jobId": "job_1", "entry": "full", "fault": None}, bedrock=bedrock)
    (event,) = got
    assert set(event) == {"message", "error"} and set(event["message"]) <= allowed
    assert set(event["error"]) == {"Error", "Cause"}
    assert event["error"]["Error"] == "FileNotFoundError"
    assert get_job("job_1")["error"] == {
        "code": "FileNotFoundError",
        "message": event["error"]["Cause"],
    }


def test_dry_run_reads_only(aws, fake_bedrock, monkeypatch):
    """dryRun(계약 v1.2): Bedrock · Textract · AgentCore를 부르지 않고 테이블 · 버킷에 쓰지 않음."""
    real_client = boto3.client

    def client(name, *a, **kw):
        assert name not in ("bedrock-runtime", "textract", "bedrock-agentcore"), name
        return real_client(name, *a, **kw)

    monkeypatch.setattr(boto3, "client", client)
    never = fake_bedrock(lambda kw: pytest.fail("dryRun은 Bedrock을 부르지 않음"))
    before = put_job("smoke-1")
    req = {"jobId": "smoke-1", "entry": "full", "fault": None, "deviceId": None, "dryRun": True}
    out = run_pipeline(req, bedrock=never, repair=lambda p: pytest.fail("수리 없음"))
    assert out == {"jobId": "smoke-1", "ok": True, "passed": True, "attempt": 0}
    for name in ("inspect", "parse", "standardize", "validate", "generate", "twintest", "repair", "finish"):  # fmt: skip
        assert getattr(h, name)(req, None)["ok"] is True
    assert h.fail({"message": req, "error": {"Error": "X", "Cause": ""}})["ok"] is True
    assert get_job("smoke-1") == before and never.calls == []
    ddb = ddb_resource()
    assert [ddb.Table(t).scan()["Count"] for t in ("autobridge_job_points", "autobridge_traces")] == [0, 0]  # fmt: skip
    keys = [o["Key"] for o in aws.list_objects_v2(Bucket="autobridge-local")["Contents"]]
    assert sorted(keys) == ["uploads/doc_1/source.xlsx", "uploads/doc_2/source.pdf"]  # 올린 원본뿐


def test_a4_to_review(aws, bedrock):
    put_job()
    out = run_pipeline({"jobId": "job_1", "entry": "full", "fault": None}, bedrock=bedrock)
    assert out == {"jobId": "job_1", "ok": True, "passed": True, "attempt": 0}
    job = get_job("job_1")
    assert (job["status"], job["step"], job["reviewLeft"]) == ("review", "finish", 0)
    assert job["progress"] == {"done": 1, "total": 1} and job["conflicts"] == []
    assert job["result"]["summary"] == "24항목 통과" and job["elapsedS"] >= 5
    # Excel 열 의미 1번 (ParsePages) + 표준 매핑 1번 + 제조사 · 모델 찾기 1번 (A4 · 표에 vendor · model 없음 → AI)
    assert job["tokens"] == {"input": 300, "output": 150}
    draft = get_json(job["draftKey"])
    assert job["draftKey"] == "jobs/job_1/profile.draft.json" and draft["readBlocks"] == [
        [0, 4],
        [24, 2],
        [32, 2],
        [530, 1],
    ]
    points = ddb_resource().Table("autobridge_job_points").scan()["Items"]
    assert {p["pointId"] for p in points} == {*PICK.values(), "unclassified_30531"}
    assert {p["reviewStatus"] for p in points} == {"pending"}
    # Excel 시트 글자는 p{시트}.txt로 (수리 · 운영 Agent가 원문을 읽음), 쪽 그림은 없음
    from autobridge_ai.store.s3 import read_page_text

    assert "Register" in (read_page_text("doc_1", 1) or "")
    # Excel: 쪽 그림 키 대신 근거 시트 이름 (B1이 그림 없이 시트 · 줄 위치를 보여 줌)
    assert all("pageImageKey" not in p for p in points) and {p["sheet"] for p in points} == {
        "Sheet"
    }
    assert get_json(job_key("job_1", "extract.json"))["inspection"]["docType"] == "excel"


def test_pdf_reading_steps(aws, bedrock):
    """PDF: 쪽 파일 · 대조 · 포인트까지. 속성 열이 'R/W' 머리글이어도 형식 칸(F004)으로 자료형을 확인해
    핵심 값이 표준 포인트가 되고 가상 시험을 거쳐 review."""
    put_job(doc={"docKey": "doc_2", "fileName": "manual.pdf", "docType": "pdf"})
    assert run_pipeline({"jobId": "job_1", "entry": "full", "fault": None}, bedrock=bedrock)["ok"] is True  # fmt: skip
    job = get_job("job_1")
    assert (job["status"], job["step"]) == ("review", "finish")
    keys = [o["Key"] for o in aws.list_objects_v2(Bucket="autobridge-local", Prefix="pages/")["Contents"]]  # fmt: skip
    assert sorted(keys) == [f"pages/doc_2/p{n}.{e}" for n in (1, 2) for e in ("png", "txt")]
    extract = get_json(job_key("job_1", "extract.json"))
    assert extract["inspection"]["pageGroups"] == [[1]] and extract["parse"]["codeRows"] == 4
    points = ddb_resource().Table("autobridge_job_points").scan()["Items"]
    assert {p["pageImageKey"] for p in points} == {"pages/doc_2/p1.png"} and len(points) == 4


@pytest.mark.contract
def test_step_inputs_and_outputs_are_contract_messages(aws, bedrock, load_contract, monkeypatch):
    """실제 실행(수리 1번 포함)에서 단계마다 받은 입력 · 낸 출력이 계약 칸만 — 출력은 StepOutput 칸 그대로,
    입력은 PipelineInput 칸 + 앞 단계 StepOutput 칸."""
    root = load_contract("messages.schema.json")
    defs = root["$defs"]
    allowed_in = set(defs["PipelineInput"]["properties"]) | set(defs["StepOutput"]["properties"])
    out_schema = {"$schema": root["$schema"], "$defs": defs, "$ref": "#/$defs/StepOutput"}
    seen: list[str] = []
    for name in ("inspect", "parse", "standardize", "validate", "generate", "twintest", "repair", "finish"):  # fmt: skip
        step = getattr(h, name)

        def spy(event, context=None, _step=step, _name=name, **deps):
            assert set(event) <= allowed_in, (_name, set(event) - allowed_in)
            out = _step(event, context, **deps)
            jsonschema.validate(out, out_schema)
            assert set(out) == set(defs["StepOutput"]["properties"]), _name
            seen.append(_name)
            return out

        monkeypatch.setattr(h, name, spy)
    put_job()
    req = {"jobId": "job_1", "entry": "full", "fault": {"type": "word_swap"}, "deviceId": None}
    jsonschema.validate(req, {"$schema": root["$schema"], "$defs": defs, "$ref": "#/$defs/PipelineInput"})  # fmt: skip
    assert run_pipeline(req, bedrock=bedrock, repair=unswap)["passed"] is True
    assert seen == ["inspect", "parse", "standardize", "validate", "generate", "twintest", "repair", "validate", "generate", "twintest", "finish"]  # fmt: skip


@pytest.mark.contract
def test_read_and_fail_paths_write_job_contract_fields(aws, bedrock, core_pdf_pages, job_contract):
    """읽기(PDF 2묶음 → 대조) · 검증 · 실패 경로가 쓴 autobridge_jobs 항목 = 공개 Job 속성 스키마(Spring 칸은
    그대로, 그 밖의 칸 없음), autobridge_job_logs 줄 = Job.logs 한 줄 (ts UTC)."""
    aws.put_object(Bucket="autobridge-local", Key="uploads/doc_3/source.pdf", Body=core_pdf_pages(5).read_bytes())  # fmt: skip
    put_job(doc={"docKey": "doc_3", "fileName": "m.pdf", "docType": "pdf"})
    pdf = get_job("job_1")  # Spring이 만든 그대로
    run_pipeline({"jobId": "job_1", "entry": "full", "fault": None}, bedrock=bedrock)
    xlsx = put_job("job_2")  # Excel → review (진행률 · 토큰 · 충돌 · 결과)
    run_pipeline({"jobId": "job_2", "entry": "full", "fault": None}, bedrock=bedrock)
    put_job("job_3", doc={"docKey": "doc_9", "fileName": "none.pdf", "docType": "pdf"})
    missing = get_job("job_3")
    run_pipeline({"jobId": "job_3", "entry": "full", "fault": None}, bedrock=bedrock)  # 원본 없음
    base = {"status", "step", "updatedAt"}
    job_contract.job(get_job("job_1"), pdf, base | {"progress", "tokens", "conflicts"})
    job_contract.job(get_job("job_2"), xlsx, base | {"progress", "tokens", "conflicts", "result", "elapsedS"})  # fmt: skip
    job_contract.job(get_job("job_3"), missing, base | {"error"})
    assert get_job("job_3")["status"] == "failed"
    logs = ddb_resource().Table("autobridge_job_logs").scan()["Items"]
    assert {line["jobId"] for line in logs} >= {"job_1"}
    for line in logs:
        job_contract.log(json.loads(json.dumps(line, default=float)))


def test_fault_test_entry_twin_test_ends_done(aws, bedrock, gimac_profile):
    """고장 시험(entry=twin_test): 초안 사본에 고장 → 수리 → done. 원래 초안은 그대로."""
    original = "jobs/job_0/profile.draft.json"
    keep = {*PICK.values(), "unclassified_30531"}  # 핵심 값 + Giga 카운터만 (시험 시간 줄임)
    gimac_profile["points"] = [p for p in gimac_profile["points"] if p["pointId"] in keep]
    aws.put_object(Bucket="autobridge-local", Key=original, Body=json.dumps(gimac_profile))
    put_job("job_2", type="fault_test", draftKey=original, doc=None)
    seen: list[dict] = []
    out = run_pipeline({"jobId": "job_2", "entry": "twin_test", "fault": {"type": "word_swap"}}, repair=lambda p: seen.append(p) or unswap(p))  # fmt: skip
    assert seen[0]["docKey"] is None  # doc 없는 작업
    assert out["passed"] and get_job("job_2")["status"] == "done"
    assert get_json(original) == gimac_profile
    assert get_job("job_2")["draftKey"] == "jobs/job_2/profile.draft.json"


def test_fault_test_repair_gets_manual_of_profile_job(aws, bedrock, gimac_profile, create_table):
    """고장 시험 작업엔 doc가 없음 — 수리 Agent가 근거 쪽을 읽게 설비 프로파일을 만든 연동 작업의 docKey를 넘김."""
    keep = {*PICK.values(), "unclassified_30531"}
    gimac_profile["points"] = [p for p in gimac_profile["points"] if p["pointId"] in keep]
    create_table("autobridge_devices", "deviceId")
    ddb_resource().Table("autobridge_devices").put_item(
        Item={"deviceId": "dev_1", "profileId": "p1", "profileVersion": 1}
    )
    aws.put_object(Bucket="autobridge-local", Key="profiles/p1/v1/profile.json",
                   Body=json.dumps(gimac_profile), Metadata={"job-id": "job_src"})  # fmt: skip
    put_job("job_src", doc={"docKey": "doc_2", "fileName": "m.pdf", "docType": "pdf"}, status="approved")  # fmt: skip
    aws.put_object(Bucket="autobridge-local", Key="jobs/job_3/profile.draft.json", Body=json.dumps(gimac_profile))  # fmt: skip
    put_job("job_3", type="fault_test", draftKey="jobs/job_3/profile.draft.json", doc=None, deviceId="dev_1")  # fmt: skip
    seen: list[dict] = []
    run_pipeline({"jobId": "job_3", "entry": "twin_test", "fault": {"type": "word_swap"}}, repair=lambda p: seen.append(p) or unswap(p))  # fmt: skip
    assert seen[0]["docKey"] == "doc_2"


def test_fault_is_injected_once_even_if_twintest_retries(aws, gimac_profile):
    """TwinTest가 다시 불려도(Lambda 재시도) 고장을 두 번 넣지 않음 — 주소 밀림이 +2가 되지 않게."""
    keep = {*PICK.values(), "unclassified_30531"}
    gimac_profile["points"] = [p for p in gimac_profile["points"] if p["pointId"] in keep]
    aws.put_object(Bucket="autobridge-local", Key="jobs/job_4/profile.draft.json", Body=json.dumps(gimac_profile))  # fmt: skip
    put_job("job_4", type="fault_test", draftKey="jobs/job_4/profile.draft.json", doc=None)
    req = {"jobId": "job_4", "entry": "twin_test", "fault": {"type": "address_shift"}}
    before = {p["pointId"]: p["source"]["address"] for p in gimac_profile["points"]}
    for _ in range(2):
        h.twintest(req)
    draft = get_json("jobs/job_4/profile.draft.json")
    assert {p["pointId"]: p["source"]["address"] for p in draft["points"]} == {k: v + 1 for k, v in before.items()}  # fmt: skip
