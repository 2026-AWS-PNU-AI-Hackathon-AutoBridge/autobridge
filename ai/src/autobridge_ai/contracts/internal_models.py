# 자동 생성 — 손으로 고치지 않습니다. 원본: contracts/openapi.internal.json (uv run poe gen-models)

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field
from enum import StrEnum
from typing import Any


class Problem(BaseModel):
    """
    RFC 9457 Problem Details with application code and request ID
    """

    model_config = ConfigDict(
        populate_by_name=True,
    )
    type: str
    title: str
    status: int
    detail: str
    instance: str
    code: str
    request_id: str = Field(..., alias="requestId")


class InterpretRequest(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    doc_key: str | None = Field(..., alias="docKey")
    request: str


class DocType(StrEnum):
    text_pdf = "text_pdf"
    scanned_pdf = "scanned_pdf"
    excel = "excel"
    bacnet_list = "bacnet_list"
    unknown = "unknown"


class WantedItem(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    point_id: str = Field(..., alias="pointId")
    label_ko: str = Field(..., alias="labelKo")
    unit: str | None = Field(...)


class RecommendedItem(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    point_id: str = Field(..., alias="pointId")
    label_ko: str = Field(..., alias="labelKo")
    unit: str | None = Field(...)


class Option(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    value: str
    label: str


class Question(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    question_id: str = Field(..., alias="questionId")
    text: str
    options: list[Option]


class Evidence(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    page: int
    row: int | None = Field(...)
    text: str


class Defaults(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    baud: int | None = Field(...)
    parity: str | None = Field(...)
    slave_id: int | None = Field(..., alias="slaveId")
    evidence: Evidence | None = Field(...)


class Question1(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    question_id: str = Field(..., alias="questionId")
    text: str
    options: list[Option]


class CandidatePoint(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    point_id: str = Field(..., alias="pointId")
    label_ko: str = Field(..., alias="labelKo")
    unit: str | None = Field(...)
    recommended: bool


class Interpretation(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    doc_type: DocType = Field(..., alias="docType")
    pages: int | None = Field(...)
    table_rows: int | None = Field(..., alias="tableRows")
    wanted: list[WantedItem]
    recommended: list[RecommendedItem]
    question: Question | None = Field(...)
    defaults: Defaults | None = Field(...)
    target_bms_hint: str | None = Field(..., alias="targetBmsHint")
    questions: list[Question1] | None = Field(
        None,
        description="되물을 질문 전체 (v1.6, question은 그 첫 번째). 질문 ID: q_volt_kind(전압 종류 — volt_avg 평균 상전압 | volt_ll 선간전압), q_target_bms(대상 BMS — bacnet_ip | modbus_tcp | rest), q_energy_dir(전력량 방향 — import 수전 | export 송전 | both)",
    )
    candidate_points: list[CandidatePoint] | None = Field(
        None,
        alias="candidatePoints",
        description="서버가 고른 후보 포인트 전체 (v1.6). recommended=true는 wanted · recommended에 든 것",
    )


class VoiceRequest(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    audio_key: str = Field(..., alias="audioKey")


class VoiceResult(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    text: str


class Mode(StrEnum):
    """
    diagnosis = E6 새 진단 (운영 Agent가 진단을 남기지 못하면 코드 진단을 남김). 없거나 null이면 chat (v1.6)
    """

    chat = "chat"
    diagnosis = "diagnosis"


class ChatTask(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    job_id: str = Field(..., alias="jobId")
    prompt: str
    context_job_id: str | None = Field(..., alias="contextJobId")
    device_id: str | None = Field(..., alias="deviceId")
    screen: str
    mode: Mode | None = Field(
        None,
        description="diagnosis = E6 새 진단 (운영 Agent가 진단을 남기지 못하면 코드 진단을 남김). 없거나 null이면 chat (v1.6)",
    )


class FinalizeRequest(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    job_id: str = Field(..., alias="jobId")
    approver: str


class FinalizeResult(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    profile_id: str = Field(..., alias="profileId")
    profile_version: int = Field(..., alias="profileVersion")
    s3_key: str = Field(..., alias="s3Key")
    points_count: int = Field(..., alias="pointsCount")
    vendor: str
    model: str


class Transport(StrEnum):
    modbus_tcp = "modbus_tcp"
    modbus_rtu = "modbus_rtu"
    bacnet_ip = "bacnet_ip"


class Connection(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    transport: Transport
    host: str | None = Field(...)
    port: int | None = Field(...)
    slave_id: int | None = Field(..., alias="slaveId")
    baud: int | None = Field(...)
    parity: str | None = Field(...)
    device_instance: int | None = Field(..., alias="deviceInstance")
    poll_ms: int = Field(..., alias="pollMs")


class IdentifyRequest(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    connection: Connection


class Candidate(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    profile_id: str = Field(..., alias="profileId")
    version: int
    score: float


class IdentifyResult(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    vendor: str | None = Field(...)
    model: str | None = Field(...)
    version: str | None = Field(...)
    method: str
    candidates: list[Candidate]


class Connection1(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    transport: Transport
    host: str | None = Field(...)
    port: int | None = Field(...)
    slave_id: int | None = Field(..., alias="slaveId")
    baud: int | None = Field(...)
    parity: str | None = Field(...)
    device_instance: int | None = Field(..., alias="deviceInstance")
    poll_ms: int = Field(..., alias="pollMs")


class QuickTestRequest(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    profile_id: str = Field(..., alias="profileId")
    version: int
    connection: Connection1


class QuickTestResult(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    passed: int
    total: int
    failed: list[Any]


class Entry(StrEnum):
    full = "full"
    twin_test = "twin_test"


class LocalPipelineRequest(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    job_id: str = Field(..., alias="jobId")
    entry: Entry
    fault: dict[str, Any] | None = Field(...)


class Status(StrEnum):
    ok = "ok"


class Health(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    status: Status
    version: str
    contract: str
