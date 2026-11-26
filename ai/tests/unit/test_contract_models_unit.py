from autobridge_ai.contracts import internal_models as im
from autobridge_ai.contracts import message_models as mm


def test_camel_case_round_trip():
    body = {"jobId": "job_1", "entry": "full", "fault": None, "deviceId": None}
    model = mm.PipelineInput.model_validate(body)
    assert model.job_id == "job_1"
    assert model.model_dump(by_alias=True, mode="json", exclude_unset=True) == body
    assert model.dry_run is None  # v1.2 선택 칸 — 없으면 false로 읽음


def test_populate_by_snake_case_name():
    req = im.FinalizeRequest.model_validate({"job_id": "job_1", "approver": "kim"})
    assert req.model_dump(by_alias=True) == {"jobId": "job_1", "approver": "kim"}


def test_nullable_fields_are_still_required():
    """계약: 모든 칸은 항상 보냄 (값이 없으면 null)."""
    model = im.ChatTask.model_validate(
        {"jobId": "j", "prompt": "p", "contextJobId": "c", "deviceId": None, "screen": "s"}
    )
    assert model.device_id is None
    assert "deviceId" in model.model_dump(by_alias=True)
