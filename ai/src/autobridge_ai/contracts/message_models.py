# 자동 생성 — 손으로 고치지 않습니다. 원본: contracts/messages.schema.json (uv run poe gen-models)

from __future__ import annotations

from typing import Any
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, RootModel
from enum import StrEnum


class AutobridgeMessagesAndProfile(RootModel[Any]):
    root: Any = Field(..., title="AutoBridge messages and profile")


class Alarms(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    pf: bool
    freq: bool
    thd: bool


class Status(StrEnum):
    ok = "ok"
    out_of_range = "out_of_range"


class Telemetry(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    device_id: str = Field(..., alias="deviceId")
    ts: AwareDatetime
    ts_ms: int = Field(..., alias="tsMs")
    volt: float
    curr: float
    power_kw: float = Field(..., alias="powerKw")
    energy_kwh: float = Field(..., alias="energyKwh")
    pf: float
    freq_hz: float = Field(..., alias="freqHz")
    alarms: Alarms
    status: Status
    profile_version: int = Field(..., alias="profileVersion")


class Transport(StrEnum):
    """
    modbus_tcp | modbus_rtu | bacnet_ip
    """

    modbus_tcp = "modbus_tcp"
    modbus_rtu = "modbus_rtu"
    bacnet_ip = "bacnet_ip"


class Connection(BaseModel):
    """
    현장 접속 정보. IoT Shadow는 null 칸을 지우므로 읽는 쪽은 빠진 칸을 null로 채운 뒤 검사한다
    """

    model_config = ConfigDict(
        populate_by_name=True,
    )
    transport: Transport = Field(..., description="modbus_tcp | modbus_rtu | bacnet_ip")
    host: str | None
    port: int | None
    slave_id: int | None = Field(..., alias="slaveId")
    baud: int | None
    parity: str | None = Field(..., description="none | even | odd")
    device_instance: int | None = Field(..., alias="deviceInstance")
    poll_ms: int = Field(..., alias="pollMs")


class ShadowConfigDesired(BaseModel):
    """
    Shadow 'config' desired (Spring → 게이트웨이). 게이트웨이는 적용한 값을 그대로 config reported로 쓴다
    """

    model_config = ConfigDict(
        populate_by_name=True,
    )
    profile_id: str = Field(..., alias="profileId")
    profile_version: int = Field(..., alias="profileVersion")
    s3_key: str = Field(..., alias="s3Key", description="profiles/{profileId}/v{n}/profile.json")
    connection: Connection = Field(
        ...,
        description="현장 접속 정보. IoT Shadow는 null 칸을 지우므로 읽는 쪽은 빠진 칸을 null로 채운 뒤 검사한다",
    )


class Comm(StrEnum):
    """
    가상 미터 통신 상태 (v1.7). normal = 정상, no_response = Modbus 요청에 답하지 않음(게이트웨이 읽기 시간 초과 → 값이 오지 않음), no_data = 답은 하지만 측정 칸을 모두 0으로 보냄. 없으면 normal
    """

    normal = "normal"
    no_response = "no_response"
    no_data = "no_data"


class ShadowTwinDesired(BaseModel):
    """
    Shadow 'twin' desired (Spring C4 → 가상 미터). 가상 미터만
    """

    model_config = ConfigDict(
        populate_by_name=True,
    )
    volt: float
    alarms: Alarms
    alarm_bits: int | None = Field(
        None,
        alias="alarmBits",
        description="30527번 상태 칸 전체 값 (v1.6). 있으면 alarms보다 우선(alarms는 3 · 4 · 6번 비트와 같게 씀)",
        ge=0,
        le=65535,
    )
    ramp_ms: int | None = Field(
        None,
        alias="rampMs",
        description="지금 전압에서 volt까지 서서히 바꾸는 시간(ms) (v1.6). 0이면 바로",
        ge=0,
        le=600000,
    )
    comm: Comm | None = Field(
        None,
        description="가상 미터 통신 상태 (v1.7). normal = 정상, no_response = Modbus 요청에 답하지 않음(게이트웨이 읽기 시간 초과 → 값이 오지 않음), no_data = 답은 하지만 측정 칸을 모두 0으로 보냄. 없으면 normal",
    )


class Command(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    name: str
    register_: int = Field(..., alias="register")
    address: int
    fc: int
    value: int


class CommandDesired(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    request_id: str = Field(..., alias="requestId")
    command: Command


class Result(StrEnum):
    written = "written"
    failed = "failed"


class Readback(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    max_demand_w: int = Field(..., alias="maxDemandW")


class CommandReported(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    request_id: str = Field(..., alias="requestId")
    result: Result
    readback: Readback
    at: AwareDatetime


class Entry(StrEnum):
    full = "full"
    twin_test = "twin_test"
    regression = "regression"


class PipelineInput(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    job_id: str = Field(..., alias="jobId")
    entry: Entry
    fault: dict[str, Any] | None
    device_id: str | None = Field(..., alias="deviceId")
    dry_run: bool | None = Field(
        None,
        alias="dryRun",
        description="스모크용 — Bedrock · Textract를 부르지 않고 설정 · 권한 · 테이블 읽기만 확인 (없으면 false)",
    )


class StepOutput(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    job_id: str = Field(..., alias="jobId")
    ok: bool
    passed: bool
    attempt: int


class Device(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    vendor: str
    model: str
    kind: str
    doc_version: str = Field(..., alias="docVersion")


class Transport1(StrEnum):
    modbus_tcp = "modbus_tcp"
    modbus_rtu = "modbus_rtu"
    bacnet_ip = "bacnet_ip"


class Connection1(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    transport: Transport1
    host: str
    port: int
    slave_id: int = Field(..., alias="slaveId")
    baud: int | None
    parity: str | None
    device_instance: int | None = Field(..., alias="deviceInstance")
    poll_ms: int = Field(..., alias="pollMs")


class Source(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    fc: int
    register_: int = Field(..., alias="register")
    address: int
    count: int
    type: str
    word_order: str = Field(..., alias="wordOrder")


class Giga(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    fc: int
    address: int
    type: str


class Inputs(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    giga: Giga


class Transform(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    expr: str
    inputs: Inputs


class Bacnet(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    object_type: str = Field(..., alias="objectType")
    instance: int
    units: str


class Evidence(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    page: int
    row: int
    text: str


class Requires(BaseModel):
    """
    지원 조건 — 예: {"model": "EX"}이면 EX 모델에서만 읽는 포인트. null이거나 없으면 모든 모델
    """

    model_config = ConfigDict(
        populate_by_name=True,
    )
    model: str


class Point(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    point_id: str = Field(..., alias="pointId")
    label_ko: str = Field(..., alias="labelKo")
    kind: str
    unit: str
    source: Source
    transform: Transform
    bacnet: Bacnet
    confidence: str
    evidence: Evidence
    access: str
    range: list[float]
    requires: Requires | None = Field(
        None,
        description='지원 조건 — 예: {"model": "EX"}이면 EX 모델에서만 읽는 포인트. null이거나 없으면 모든 모델',
    )


class ProfileDoc(BaseModel):
    model_config = ConfigDict(
        populate_by_name=True,
    )
    schema_version: str = Field(..., alias="schemaVersion")
    profile_id: str = Field(..., alias="profileId")
    version: int
    source_doc_hash: str = Field(..., alias="sourceDocHash")
    device: Device
    connection: Connection1
    read_blocks: list[list[int]] = Field(
        ...,
        alias="readBlocks",
        description="[시작 주소, 칸 수] 한 번에 읽을 묶음 (최대 124칸). 읽기 명령(fc)은 묶음 안 포인트의 source.fc를 따르고, 서로 다른 fc의 포인트가 같은 주소 범위에 있으면 fc마다 따로 읽는다",
    )
    points: list[Point]
    site_checks: list[str] = Field(..., alias="siteChecks")
    created_by: str = Field(..., alias="createdBy")
    created_at: AwareDatetime = Field(..., alias="createdAt")
