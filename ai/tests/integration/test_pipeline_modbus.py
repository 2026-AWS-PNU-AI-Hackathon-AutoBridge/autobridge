"""파이프라인 · 가상 시험을 실제 Modbus TCP 가상 미터로 — 단위 시험이 쓰는 `direct_link`가 같은 판정을 내는지도 본다."""

import json

import boto3
import pytest
from moto import mock_aws
from tests.unit.pipeline.support import CORE_KEEP, put_job, unswap

from autobridge_ai.pipeline.local_runner import run_pipeline
from autobridge_ai.store.dynamodb import get_job
from autobridge_ai.store.s3 import get_json
from autobridge_ai.twin.faults import FAULTS, inject
from autobridge_ai.twin.run_twin_test import direct_link, run_twin_test


@pytest.fixture
def aws(clean_env, create_table):
    clean_env.setenv("AWS_DEFAULT_REGION", "ap-northeast-2")
    with mock_aws():
        for name, *keys in (
            ("autobridge_jobs", "jobId"),
            ("autobridge_job_points", "jobId", "pointId"),
            ("autobridge_job_logs", "jobId", "seq"),
            ("autobridge_tests", "scope", "metric"),
        ):
            create_table(name, *keys)
        s3 = boto3.client("s3")
        s3.create_bucket(
            Bucket="autobridge-local",
            CreateBucketConfiguration={"LocationConstraint": "ap-northeast-2"},
        )
        yield s3


def test_fault_test_is_repaired_over_modbus(aws, gimac_profile):
    """고장 시험(entry=twin_test): 실제 미터에서 word_swap이 잡히고, 수리 뒤 재시험이 통과해 done."""
    gimac_profile["points"] = [p for p in gimac_profile["points"] if p["pointId"] in CORE_KEEP]
    aws.put_object(Bucket="autobridge-local", Key="jobs/job_0/profile.draft.json", Body=json.dumps(gimac_profile))  # fmt: skip
    put_job("job_2", type="fault_test", draftKey="jobs/job_0/profile.draft.json", doc=None)
    seen: list[dict] = []
    req = {"jobId": "job_2", "entry": "twin_test", "fault": {"type": "word_swap"}}
    out = run_pipeline(req, repair=lambda p: seen.append(p) or unswap(p))
    job = get_job("job_2")
    assert job is not None
    assert (out["passed"], out["attempt"], job["status"]) == (True, 1, "done")
    assert len(seen) == 1
    assert get_json("jobs/job_0/profile.draft.json") == gimac_profile  # 원래 초안은 그대로


@pytest.mark.parametrize("fault", [None, *FAULTS])
def test_direct_link_judges_like_modbus(core_profile, fault):
    """소켓 없는 연결과 실제 Modbus TCP 연결이 같은 프로파일에 같은 판정(항목 · 실패 종류 · 검사별 잡힘)을 낸다."""
    profile = inject(core_profile, fault) if fault else core_profile
    direct = run_twin_test(profile, link=direct_link)
    modbus = run_twin_test(profile)
    assert direct.for_agent() == modbus.for_agent()
    assert direct.caught == modbus.caught
