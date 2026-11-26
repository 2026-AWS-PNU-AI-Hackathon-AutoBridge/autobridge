"""환경 변수(docs/ai/configuration.md '환경 변수' 표) · config/models.yaml 읽기.

모델 ID와 추론 설정의 원본은 config/models.yaml 하나입니다. 환경 변수로 모델을 바꾸지 않습니다
(docs/ai/configuration.md).
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import AliasChoices, BaseModel, ConfigDict, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# 레포(개발 · editable 설치)는 레포 루트의 config/, 이미지는 작업 폴더(WORKDIR · Lambda /var/task)의 config/
_MODELS_YAML_CANDIDATES = (
    Path(__file__).resolve().parents[2] / "config" / "models.yaml",
    Path("config") / "models.yaml",
)


def models_yaml_path() -> Path:
    for path in _MODELS_YAML_CANDIDATES:
        if path.is_file():
            return path
    raise FileNotFoundError(f"config/models.yaml이 없습니다: {_MODELS_YAML_CANDIDATES}")


class ModelPrice(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    input: float = Field(ge=0)
    output: float = Field(ge=0)


class ModelConfig(BaseModel):
    """모델 하나의 ID · 추론 설정.

    temperature가 None이면 inferenceConfig에 넣지 않는다 — Haiku 5.5 · Sonnet 5.5는 기본값이 아닌
    temperature를 거절한다. price는 호출 로그의 비용 추정에만 쓴다(USD / 100만 토큰).
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    model_id: str
    temperature: float | None = Field(default=None, ge=0, le=1)
    max_tokens: int = Field(gt=0)
    price: ModelPrice | None = None
    # None이면 모델 기본(Haiku 5.5 · Sonnet 5.5는 adaptive 생각). 글자를 옮겨 적는 일은 생각이 출력 토큰만 늘림
    thinking: Literal["adaptive", "disabled"] | None = None

    def cost_usd(self, input_tokens: int, output_tokens: int) -> float | None:
        if self.price is None:
            return None
        return (input_tokens * self.price.input + output_tokens * self.price.output) / 1e6

    def request_fields(self) -> dict[str, Any]:
        """Converse additionalModelRequestFields (생각 설정). 설정이 없으면 빈 dict."""
        return {"thinking": {"type": self.thinking}} if self.thinking else {}

    def inference_config(self) -> dict[str, int | float]:
        """Converse inferenceConfig. temperature가 None이면 키를 넣지 않습니다."""
        config: dict[str, int | float] = {"maxTokens": self.max_tokens}
        if self.temperature is not None:
            config["temperature"] = self.temperature
        return config


class ModelsConfig(BaseModel):
    """config/models.yaml — 읽기는 Haiku, 해석 · Agent는 Sonnet에서 출발."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    reading: ModelConfig
    interpret: ModelConfig
    agent: ModelConfig


def load_models(path: Path | None = None) -> ModelsConfig:
    path = path or models_yaml_path()
    return ModelsConfig.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))


class Settings(BaseSettings):
    """docs/ai/configuration.md 표의 환경 변수 (AUTOBRIDGE_* · AWS_REGION). 로컬 전용 값(주소 · 토큰)은 .env.example."""

    model_config = SettingsConfigDict(
        env_prefix="AUTOBRIDGE_",
        env_file=".env",
        env_ignore_empty=True,
        extra="ignore",
        frozen=True,
    )

    # 비어 있으면 운영으로 본다 — 토큰 검사 · 로컬 전용 경로를 실수로 열지 않게. 로컬은 .env · compose가 local을 넣음
    env: Literal["local", "aws"] = "aws"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    aws_region: str = Field(
        default="ap-northeast-2", validation_alias=AliasChoices("AWS_REGION", "aws_region")
    )
    bucket: str = "autobridge-local"
    table_prefix: str = "autobridge_"
    dynamodb_endpoint: str | None = None  # 로컬만 (http://dynamodb:8000)
    s3_endpoint: str | None = None  # 로컬만 (http://s3:9000, compose 서비스 s3)
    internal_token: SecretStr | None = None  # 로컬: local-dev-token / AWS: Secrets Manager
    iot_mode: Literal["local", "aws"] = "local"
    iot_endpoint: str | None = None  # AWS만
    edge_url: str = "http://edge-gateway:8090"
    site: str = "main"
    repair_runtime_arn: str | None = None  # 로컬: http://agent-runtime:8080 / AWS: Runtime ARN
    ops_runtime_arn: str | None = None
    meter_port: int = 5020  # 가상 미터(meter)가 듣는 Modbus TCP 포트
    # 가상 미터가 따라갈 twin Shadow의 deviceId (쉼표). `*`(모든 설비)는 로컬 전용
    meter_devices: str = ""
    local_shadow_file: str | None = (
        None  # 로컬만: 게이트웨이 Shadow를 남길 JSON 파일 (없으면 메모리)
    )
    identify_ports: str = "502,5020"  # 운영에서 게이트웨이 /identify가 접속할 수 있는 Modbus 포트

    @model_validator(mode="after")
    def _local_only_values(self) -> Settings:
        if self.env != "local" and "*" in self.meter_device_ids():
            raise ValueError("AUTOBRIDGE_METER_DEVICES='*'는 AUTOBRIDGE_ENV=local에서만 씁니다")
        return self

    @property
    def is_local(self) -> bool:
        return self.env == "local"

    def token(self) -> str | None:
        """내부 토큰 원문 (비교 · 전달할 때만 꺼냄 — 설정을 로그에 찍어도 보이지 않게 SecretStr)."""
        return self.internal_token.get_secret_value() if self.internal_token else None

    def identify_port_list(self) -> set[int]:
        return {int(p) for p in self.identify_ports.split(",") if p.strip()}

    def meter_device_ids(self) -> list[str]:
        return [d.strip() for d in self.meter_devices.split(",") if d.strip()]

    def table(self, name: str) -> str:
        """테이블 이름 = 접두사 + 이름 (예: jobs → autobridge_jobs)."""
        return f"{self.table_prefix}{name}"

    def store_kwargs(self, service: Literal["dynamodb", "s3"]) -> dict[str, str | None]:
        """저장소(DynamoDB · S3) boto3 인자. 로컬 주소가 있으면 그 주소와 가짜 키(DynamoDB Local ·
        SeaweedFS는 아무 키나 받음)를 줍니다. 그래서 AWS_ACCESS_KEY_ID를 가짜로 덮지 않아도 되고,
        Bedrock · AgentCore는 이 컴퓨터의 실제 자격 증명(기본 프로필 · AWS_PROFILE)으로 갑니다."""
        endpoint = {"dynamodb": self.dynamodb_endpoint, "s3": self.s3_endpoint}[service]
        kwargs: dict[str, str | None] = {"region_name": self.aws_region, "endpoint_url": endpoint}
        if endpoint:
            kwargs |= {"aws_access_key_id": "local", "aws_secret_access_key": "local"}
        return kwargs


@lru_cache
def get_settings() -> Settings:
    return Settings()


@lru_cache
def get_models() -> ModelsConfig:
    return load_models()
