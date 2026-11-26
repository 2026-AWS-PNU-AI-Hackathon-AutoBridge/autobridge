"""I4 프로파일 확정 — 사람 수정 반영 → ProfileDoc → 규칙 검사 → S3 → autobridge_registry (moto)."""

import json
from datetime import UTC, datetime
from decimal import Decimal

import pytest

from autobridge_ai.api.services import ApiError
from autobridge_ai.contracts.internal_models import FinalizeRequest
from autobridge_ai.store.registry import RegistryFinalizer, review_changes

JOB = "job_01JD3R0A2B3C4D5E6F7G8H9J0K"


def _finalize(review_job, approver="engineer-01", job=JOB, **kw):
    ddb, s3 = review_job
    return RegistryFinalizer(dynamodb=ddb, s3=s3, **kw).finalize(
        FinalizeRequest(jobId=job, approver=approver)
    )


def _profile(s3, version: int) -> dict:
    key = f"profiles/prof_lselectric_gimac1000/v{version}/profile.json"
    return json.loads(s3.get_object(Bucket="autobridge-test", Key=key)["Body"].read())


def test_finalize_applies_human_edit_and_is_idempotent(review_job):
    ddb, s3 = review_job
    ddb.Table("autobridge_job_points").update_item(
        Key={"jobId": JOB, "pointId": "volt_avg"},
        UpdateExpression="SET reviewStatus = :e, editedChanges = :c",
        ExpressionAttributeValues={":e": "edited", ":c": {"source": {"wordOrder": "CDAB"}}},
    )
    first = _finalize(review_job)
    assert (first.profile_version, first.points_count) == (1, 40)
    doc = _profile(s3, 1)
    assert doc["points"][0]["source"]["wordOrder"] == "CDAB"
    assert (doc["createdBy"], doc["version"]) == ("engineer-01", 1)
    item = ddb.Table("autobridge_registry").get_item(
        Key={"profileId": "prof_lselectric_gimac1000", "version": 1}
    )["Item"]
    assert (item["reason"], item["docVersion"]) == ("human_edit", "V4.4")
    assert _finalize(review_job, approver="someone-else") == first  # 같은 jobId → 첫 결과
    jobs = ddb.Table("autobridge_jobs")
    jobs.put_item(Item=jobs.get_item(Key={"jobId": JOB})["Item"] | {"jobId": "job_2"})
    for row in ddb.Table("autobridge_job_points").scan()["Items"]:
        ddb.Table("autobridge_job_points").put_item(Item=row | {"jobId": "job_2"})
    seen, blocks = [], doc["readBlocks"]
    second = _finalize(review_job, job="job_2", read_blocks=lambda pts: seen.append(1) or blocks)
    assert second.profile_version == 2 and seen == [1]  # 사람이 고친 뒤 읽기 묶음 다시 (AI-04)
    assert _profile(s3, 2)["readBlocks"] == blocks
    assert _finalize(review_job) == first  # A 확정 → B 확정 → A 재호출: A의 첫 결과 (v1)


def test_finalize_applies_screen_review_changes(review_job):
    """화면 B2 수정(ReviewChanges: unit · scale · wordOrder · choice, null = 그대로)도 Point 칸으로 바꿔 반영."""
    ddb, s3 = review_job
    changes = {"unit": "kV", "scale": 0.002, "wordOrder": "CDAB", "choice": None}
    ddb.Table("autobridge_job_points").update_item(
        Key={"jobId": JOB, "pointId": "volt_avg"},
        UpdateExpression="SET reviewStatus = :e, editedChanges = :c",
        ExpressionAttributeValues={
            ":e": "edited",
            ":c": json.loads(json.dumps(changes), parse_float=Decimal),
        },
    )
    _finalize(review_job, check=lambda doc, pages: [])
    point = _profile(s3, 1)["points"][0]
    assert (point["unit"], point["source"]["wordOrder"]) == ("kV", "CDAB")
    assert point["transform"]["expr"] == "raw * 0.002"


@pytest.mark.parametrize(
    ("expr", "scale", "want"),
    [
        ("raw", 0.001, "raw * 0.001"),
        ("raw * 0.001", 1, "raw"),
        ("(raw + giga * 1e9) * 0.001", 0.01, "(raw + giga * 1e9) * 0.01"),
    ],
)
def test_review_changes_scale(expr, scale, want):
    point = {"transform": {"expr": expr}}
    assert review_changes(
        point, {"unit": None, "scale": scale, "wordOrder": None, "choice": None}
    ) == {"transform": {"expr": want}}


def test_finalize_resumes_after_s3_only_attempt(review_job):
    """앞 시도가 S3까지만 쓰고 끊겼으면 그 파일 내용으로 이어서 등록 — 재시도 시각 · approver는 무시."""
    ddb, _ = review_job
    registry, jobs = ddb.Table("autobridge_registry"), ddb.Table("autobridge_jobs")
    key = {"profileId": "prof_lselectric_gimac1000", "version": 1}
    first = _finalize(review_job)
    item = registry.get_item(Key=key)["Item"]
    registry.delete_item(Key=key)
    later = lambda: datetime(2030, 1, 1, tzinfo=UTC)  # noqa: E731
    assert _finalize(review_job, approver="someone-else", now=later) == first
    again = registry.get_item(Key=key)["Item"]
    assert (again["createdBy"], again["createdAt"]) == ("engineer-01", item["createdAt"])
    registry.delete_item(Key=key)
    jobs.put_item(Item=jobs.get_item(Key={"jobId": JOB})["Item"] | {"jobId": "job_3"})
    with pytest.raises(ApiError) as err:  # 다른 작업이 같은 버전 파일을 가졌으면 409
        _finalize(review_job, job="job_3")
    assert err.value.code == "CONFLICT"


@pytest.mark.parametrize(("job", "code"), [("job_none", "NOT_FOUND"), (JOB, "CONFLICT")])
def test_finalize_job_errors(review_job, job, code):
    ddb, _ = review_job
    ddb.Table("autobridge_jobs").update_item(
        Key={"jobId": JOB}, UpdateExpression="SET #s = :r", ExpressionAttributeNames={"#s": "status"},
        ExpressionAttributeValues={":r": "running"},
    )  # fmt: skip
    with pytest.raises(ApiError) as err:
        _finalize(review_job, job=job)
    assert err.value.code == code


@pytest.mark.parametrize(
    ("row", "code"),
    [
        ({"confidence": "review", "reviewStatus": "pending"}, "REVIEW_NOT_DONE"),
        ({"reviewStatus": "edited", "editedChanges": {"pointId": "x"}}, "VALIDATION_FAILED"),
        (
            {"reviewStatus": "edited", "editedChanges": {"source": {"count": "two"}}},
            "VALIDATION_FAILED",
        ),
        ({"reviewStatus": "edited", "editedChanges": {"source": {"count": 1}}}, "CONFLICT"),
    ],
)
def test_finalize_point_errors(review_job, row, code):
    ddb, s3 = review_job
    ddb.Table("autobridge_job_points").put_item(Item={"jobId": JOB, "pointId": "volt_avg"} | row)
    with pytest.raises(ApiError) as err:
        _finalize(review_job)
    assert err.value.code == code
    assert "Contents" not in s3.list_objects_v2(Bucket="autobridge-test", Prefix="profiles/")


def test_finalize_without_page_text_skips_evidence(review_job):
    """쪽 글자가 없는 문서(Excel · BACnet)는 근거 검사를 빼고 규칙 검사."""
    _, s3 = review_job
    for obj in s3.list_objects_v2(Bucket="autobridge-test", Prefix="pages/")["Contents"]:
        s3.delete_object(Bucket="autobridge-test", Key=obj["Key"])
    assert _finalize(review_job).profile_version == 1


@pytest.mark.parametrize(
    "changes",
    [
        {"access": "write"},  # 읽기 포인트를 쓰기로
        {"source": {"fc": 5}},
        {"labelKo": "MAX DEMAND W RESET"},  # 차단 판단에 쓰는 이름
        {"evidence": {"page": 1, "row": 1, "text": "x"}},
    ],
)
def test_human_edit_cannot_touch_control_fields(review_job, changes):
    """사람 수정으로 제어 허용 목록 · 차단 판단에 쓰는 칸을 바꾸지 못함 (400)."""
    ddb, _ = review_job
    ddb.Table("autobridge_job_points").update_item(
        Key={"jobId": JOB, "pointId": "volt_avg"},
        UpdateExpression="SET reviewStatus = :e, editedChanges = :c",
        ExpressionAttributeValues={":e": "edited", ":c": changes},
    )
    with pytest.raises(ApiError) as err:
        _finalize(review_job)
    assert err.value.code == "VALIDATION_FAILED"


def test_write_point_address_is_locked():
    from autobridge_ai.store.registry import locked_fields

    write = {"access": "write"}
    assert locked_fields(write, {"source": {"address": 3}}) == ["source.address"]
    assert locked_fields({"access": "read"}, {"source": {"address": 3}, "unit": "V"}) == []
