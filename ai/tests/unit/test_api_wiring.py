"""ai-api 연결(wiring) — I5 장치 인식(게이트웨이 + 등록부) · I6 빠른 시험(S3 → twin) · I7 (moto)."""

import json
from types import SimpleNamespace
from typing import cast

import boto3
import pytest
from moto import mock_aws
from tests.support import ddb_resource

from autobridge_ai.api import main, wiring
from autobridge_ai.api.services import ApiError, Services
from autobridge_ai.contracts.internal_models import (
    Entry,
    IdentifyRequest,
    LocalPipelineRequest,
    QuickTestRequest,
)
from autobridge_ai.settings import Settings, get_settings
from autobridge_ai.store.s3 import profile_key

NO_SETTINGS = cast(
    Settings, SimpleNamespace()
)  # 게이트웨이 호출(post)을 바꿔 끼우면 설정은 읽지 않음
PID = "prof_lselectric_gimac1000"
JOB = "job_01JD3R0A2B3C4D5E6F7G8H9J0K"
CONN = {
    "transport": "modbus_tcp",
    "host": "10.0.3.21",
    "port": 5020,
    "slaveId": 1,
    "baud": None,
    "parity": None,
    "deviceInstance": None,
    "pollMs": 1000,
}
INFO = {"vendor": "LS  electric", "model": "GIMAC1000", "version": "v", "method": "modbus_43"}


@mock_aws
def test_identify_compares_registry():
    ddb = ddb_resource(region_name="ap-northeast-2")
    registry = ddb.create_table(
        TableName="autobridge_registry",
        KeySchema=[
            {"AttributeName": "profileId", "KeyType": "HASH"},
            {"AttributeName": "version", "KeyType": "RANGE"},
        ],
        AttributeDefinitions=[
            {"AttributeName": "profileId", "AttributeType": "S"},
            {"AttributeName": "version", "AttributeType": "N"},
        ],
        BillingMode="PAY_PER_REQUEST",
    )
    rows = [(PID, 1, "LS ELECTRIC", "GIMAC1000"), (PID, 2, "LS ELECTRIC", "GIMAC1000"),
            ("prof_x", 1, "LS ELECTRIC", "X"), ("prof_job_old", 1, "LSELECTRIC", "gimac-1000")]  # fmt: skip
    for pid, version, vendor, model in rows:
        registry.put_item(Item={"profileId": pid, "version": version, "vendor": vendor, "model": model})  # fmt: skip
    ident = wiring.GatewayIdentifier(NO_SETTINGS, registry, post=lambda body: (200, INFO))
    out = ident.identify(IdentifyRequest.model_validate({"connection": CONN}))
    # 이미 "LSELECTRIC"으로 저장된 프로파일도 비교 키로 같은 장치 (공백 · 대소문자 · 기호 무시)
    got = [(c.profile_id, c.version, c.score) for c in out.candidates]
    assert got == [("prof_job_old", 1, 1.0), (PID, 2, 1.0)]
    assert (out.vendor, out.model, out.method) == ("LS ELECTRIC", "GIMAC1000", "modbus_43")


@pytest.mark.parametrize(
    ("post", "code"),
    [
        (lambda b: (409, {}), "DEVICE_OFFLINE"),
        (lambda b: (500, {}), "UPSTREAM_AI_FAILED"),
        (lambda b: (_ for _ in ()).throw(OSError("down")), "UPSTREAM_AI_FAILED"),
    ],
)
def test_identify_gateway_errors(post, code):
    with pytest.raises(ApiError) as err:
        wiring.GatewayIdentifier(NO_SETTINGS, post=post).identify(
            IdentifyRequest.model_validate({"connection": CONN})
        )
    assert err.value.code == code


@mock_aws
def test_quick_test_reads_profile_and_runs_twin(api_env, monkeypatch, gimac_profile):
    from autobridge_ai.twin import run_twin_test

    s3 = boto3.client("s3", region_name="ap-northeast-2")
    s3.create_bucket(
        Bucket="autobridge-test", CreateBucketConfiguration={"LocationConstraint": "ap-northeast-2"}
    )
    s3.put_object(Bucket="autobridge-test", Key=profile_key(PID, 1), Body=json.dumps(gimac_profile))
    got = []
    result = SimpleNamespace(for_agent=lambda: {"passed": 23, "total": 24, "failed": [{"x": 1}]})
    monkeypatch.setattr(run_twin_test, "run_twin_test", lambda p: got.append(p) or result)
    tester = wiring.TwinQuickTester(get_settings(), s3)
    req = QuickTestRequest.model_validate({"profileId": PID, "version": 1, "connection": CONN})
    assert (tester.quick_test(req).passed, got) == (23, [gimac_profile])
    with pytest.raises(ApiError) as err:
        tester.quick_test(req.model_copy(update={"version": 9}))
    assert err.value.code == "NOT_FOUND"


def test_build_services_wires_ready_modules(api_env, monkeypatch):
    from autobridge_ai.pipeline import local_runner

    started = []
    monkeypatch.setattr(local_runner, "start_pipeline", started.append)
    services = wiring.build_services()
    services.local_pipeline.start(LocalPipelineRequest(jobId=JOB, entry=Entry.full, fault=None))
    assert started == [{"jobId": JOB, "entry": "full", "fault": None}]  # 로컬 실행기(env=local)
    assert wiring.build_services(Settings(env="aws")).local_pipeline is None
    assert isinstance(main.app.state.services, Services)
