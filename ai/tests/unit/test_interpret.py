"""I1 요청 이해(가짜 Bedrock · moto S3) · I2 받아쓰기(moto Transcribe · S3)."""

import contextlib
from types import SimpleNamespace

import boto3
import pytest
from moto import mock_aws

from autobridge_ai.api.interpret import BedrockInterpreter, TranscribeTranscriber, comm_pages
from autobridge_ai.api.services import ApiError
from autobridge_ai.contracts.internal_models import InterpretRequest, VoiceRequest
from autobridge_ai.settings import get_settings

DOC = "doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X"
OPTION = {"value": "volt_avg", "label": "평균"}
LINE = "Communication default: baud 38400 parity none slave 1"
NO_PARITY = {"baud": 38400, "parity": None, "slaveId": 1, "page": 1, "text": LINE}
BAD = {"baud": 9999, "parity": "none", "slaveId": 1, "page": 1, "text": "baud 9999"}


def _answer(**over) -> dict:
    return {
        "wanted": ["volt_avg", "curr_avg", "volt_avg"],
        "recommended": ["curr_avg", "freq"],
        "question": {"questionId": "q1", "text": "평균인가요?", "options": [OPTION]},
        "defaults": {"baud": 38400, "parity": "none", "slaveId": 1, "page": 1, "text": LINE},
        "targetBmsHint": None,
    } | over


@pytest.fixture
def s3(api_env):
    with mock_aws():
        client = boto3.client("s3", region_name="ap-northeast-2")
        client.create_bucket(
            Bucket="autobridge-test",
            CreateBucketConfiguration={"LocationConstraint": "ap-northeast-2"},
        )
        yield client


def test_comm_pages_keeps_only_setting_pages(comm_pdf, monkeypatch):
    assert list(comm_pages(comm_pdf)) == [1]
    from autobridge_ai.api import interpret  # 상한이 차도 설정 열쇠말이 많은 쪽(3쪽)이 먼저

    texts = ["통신 프로토콜 설명 " * 9, "목차", "Baud rate 38400 · Parity none · 국번 1"]
    pages = [SimpleNamespace(extract_text=lambda t=t: t) for t in texts]
    monkeypatch.setattr(interpret.pdfplumber, "open", lambda p: contextlib.nullcontext(SimpleNamespace(pages=pages)))  # fmt: skip
    monkeypatch.setattr(interpret, "MAX_TEXT", 60)
    assert list(comm_pages(comm_pdf)) == [1, 3] and "Parity" in comm_pages(comm_pdf)[3]


@pytest.mark.parametrize(
    ("answer", "evidence_page"),
    [(_answer(), 1), (_answer(defaults=BAD), 0), (_answer(defaults=NO_PARITY), 1)],
)
def test_interpret_builds_contract_shape(s3, comm_pdf, fake_bedrock, answer, evidence_page):
    s3.upload_file(str(comm_pdf), "autobridge-test", f"uploads/{DOC}/source.pdf")
    bedrock = fake_bedrock(lambda kw: answer)
    out = BedrockInterpreter(get_settings(), s3=s3, bedrock=bedrock).interpret(
        InterpretRequest(docKey=DOC, request="전압 전류 연결해 줘")
    )
    assert (out.doc_type, out.pages) == ("text_pdf", 2)
    assert [w.point_id for w in out.wanted] == ["volt_avg", "curr_avg"]  # 중복 제거
    assert [r.point_id for r in out.recommended] == ["freq"]  # wanted와 겹치면 뺌
    assert out.wanted[0].label_ko == "평균 전압" and out.wanted[0].unit == "V"  # 사전에서
    assert out.defaults.evidence.page == evidence_page  # 근거가 쪽 글자에 없으면 현장 확인
    if answer["defaults"] is NO_PARITY:  # 근거가 맞는 baud는 살리고 비운 parity만 현장 확인 기본값
        assert (out.defaults.baud, out.defaults.parity) == (38400, "none")
        assert out.defaults.evidence.text.endswith("현장 확인: parity (매뉴얼에서 찾지 못함)")
    assert bedrock.calls[0]["outputConfig"]["textFormat"]["type"] == "json_schema"


def test_interpret_errors(s3, comm_pdf, fake_bedrock):
    req = InterpretRequest(docKey=DOC, request="r")
    with pytest.raises(ApiError) as err:
        BedrockInterpreter(get_settings(), s3=s3, bedrock=fake_bedrock(lambda kw: "x")).interpret(
            req
        )
    assert err.value.code == "NOT_FOUND"
    s3.upload_file(str(comm_pdf), "autobridge-test", f"uploads/{DOC}/source.pdf")
    with pytest.raises(ApiError) as err:
        BedrockInterpreter(get_settings(), s3=s3, bedrock=fake_bedrock(lambda kw: "x")).interpret(
            req
        )
    assert err.value.code == "UPSTREAM_AI_FAILED"


def test_interpret_without_doc_key_is_not_found(s3, fake_bedrock):
    """docKey가 null이면 올린 파일이 없는 것과 같다 — Bedrock을 부르지 않고 404."""
    bedrock = fake_bedrock(lambda kw: pytest.fail("부르지 않음"))
    with pytest.raises(ApiError) as err:
        BedrockInterpreter(get_settings(), s3=s3, bedrock=bedrock).interpret(
            InterpretRequest(docKey=None, request="r")
        )
    assert (err.value.status, err.value.code) == (404, "NOT_FOUND")


def test_interpret_unreadable_document_is_validation_error(s3, fake_bedrock):
    """깨진 PDF는 500이 아니라 VALIDATION_FAILED(400) — Bedrock을 부르기 전에 멈춤."""
    s3.put_object(
        Bucket="autobridge-test", Key=f"uploads/{DOC}/source.pdf", Body=b"%PDF-1.4 broken"
    )
    bedrock = fake_bedrock(lambda kw: _answer())
    with pytest.raises(ApiError) as err:
        BedrockInterpreter(get_settings(), s3=s3, bedrock=bedrock).interpret(
            InterpretRequest(docKey=DOC, request="r")
        )
    assert (err.value.status, err.value.code) == (400, "VALIDATION_FAILED")
    assert bedrock.calls == []


def test_interpret_adds_questions_and_candidates(s3, comm_pdf, fake_bedrock):
    """v1.6: questions = 모델 질문 + 코드 질문(ID 중복 제거), candidatePoints = 사전 전체 (고른 것 먼저)."""
    s3.upload_file(str(comm_pdf), "autobridge-test", f"uploads/{DOC}/source.pdf")
    first = {"questionId": "q_volt_kind", "text": "평균인가요?", "options": [OPTION]}
    answer = _answer(wanted=["volt_avg", "energy_active_import"], question=first)
    bedrock = fake_bedrock(lambda kw: answer)
    out = BedrockInterpreter(get_settings(), s3=s3, bedrock=bedrock).interpret(
        InterpretRequest(docKey=DOC, request="전압 · 전력량")
    )
    ids = [q.question_id for q in out.questions]
    assert ids == [
        "q_volt_kind",
        "q_energy_dir",
        "q_target_bms",
    ]  # 모델 질문이 맨 앞, 겹친 코드 질문은 뺌
    assert out.questions[0].text == "평균인가요?" and out.question.question_id == "q_volt_kind"
    cands = out.candidate_points
    assert cands is not None
    picked = ["volt_avg", "energy_active_import", "curr_avg", "freq"]
    assert [c.point_id for c in cands[:4]] == picked
    assert all(c.recommended for c in cands[:4]) and not any(c.recommended for c in cands[4:])
    assert len({c.point_id for c in cands}) == len(cands) > 20 and cands[0].label_ko == "평균 전압"


def test_questions_follow_request_kind():
    from autobridge_ai.api.interpret import questions

    # 전류 · 전력량만이면 전압 질문 없음, BMS 이름이 있으면 BMS 질문 없음
    assert [
        q["questionId"] for q in questions(None, ["curr_avg", "energy_active_import"], "B")
    ] == ["q_energy_dir"]
    assert [q["questionId"] for q in questions(None, ["volt_ab"], None)] == [
        "q_volt_kind",
        "q_target_bms",
    ]


def test_prompt_names_code_question_ids():
    """실측: 모델이 전압 종류를 voltage_type으로 물어 코드 질문 q_volt_kind와 겹침 — 같은 ID · 보기를 쓰게 알림."""
    from autobridge_ai.api.interpret import QUESTIONS, SYSTEM

    for qid, _, _, options in QUESTIONS:
        assert f"{qid}({'|'.join(v for v, _ in options)})" in SYSTEM
    # 실측: 되물을 전력량을 wanted에서 빼 '누적 전력량' 요청이 요청 포인트가 되지 않음 — 흔한 뜻으로 넣게 함
    assert "wanted에서 빼지 않고" in SYSTEM and "energy_active_import" in SYSTEM


def test_transcribe_waits_for_job(s3):
    s3.put_object(Bucket="autobridge-test", Key=f"uploads/{DOC}/source.webm", Body=b"audio")
    seen = []
    text = {"results": {"transcripts": [{"transcript": "전압 연결해 줘"}]}}

    def fetch(uri):
        seen.append(uri)
        return text

    tr = TranscribeTranscriber(get_settings(), s3=s3, fetch=fetch, sleep=lambda s: None)
    assert tr.transcribe(VoiceRequest(audioKey=DOC)).text == "전압 연결해 줘"
    assert seen[0].startswith("https://")
    assert boto3.client("transcribe", region_name="ap-northeast-2").list_transcription_jobs()["TranscriptionJobSummaries"] == []  # fmt: skip
    s3.put_object(Bucket="autobridge-test", Key="uploads/doc_x/source.txt", Body=b"x")
    with pytest.raises(ApiError) as err:
        tr.transcribe(VoiceRequest(audioKey="doc_x"))
    assert err.value.code == "VALIDATION_FAILED"


def test_transcribe_failure_and_timeout(s3, monkeypatch):
    from autobridge_ai.api import interpret

    s3.put_object(Bucket="autobridge-test", Key=f"uploads/{DOC}/source.webm", Body=b"audio")

    class Stuck:
        def __init__(self, status):
            self.status = status

        def start_transcription_job(self, **kw):
            pass

        def delete_transcription_job(self, **kw):
            deleted.append(kw["TranscriptionJobName"])

        def get_transcription_job(self, **kw):
            return {
                "TranscriptionJob": {"TranscriptionJobStatus": self.status, "FailureReason": "bad"}
            }

    monkeypatch.setattr(interpret, "TRANSCRIBE_WAIT_S", -1)
    deleted = []
    for status, code in [("FAILED", "UPSTREAM_AI_FAILED"), ("IN_PROGRESS", "UPSTREAM_TIMEOUT")]:
        tr = TranscribeTranscriber(
            get_settings(), s3=s3, client=Stuck(status), sleep=lambda s: None
        )
        with pytest.raises(ApiError) as err:
            tr.transcribe(VoiceRequest(audioKey=DOC))
        assert err.value.code == code
    assert len(deleted) == 2  # 실패 · 시간 초과 작업도 지움
