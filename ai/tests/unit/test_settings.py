from pathlib import Path

import pytest
from pydantic import ValidationError
from tests.support import EnvSettings

from autobridge_ai.settings import get_models, get_settings, load_models


def test_defaults(clean_env):
    clean_env.delenv("AUTOBRIDGE_ENV")
    s = EnvSettings()
    assert s.env == "aws"  # 비면 운영 (fail-closed)
    assert s.aws_region == "ap-northeast-2"
    assert s.bucket == "autobridge-local"
    assert s.table("jobs") == "autobridge_jobs"
    assert s.iot_mode == "local"
    assert s.meter_port == 5020
    assert s.internal_token is None


def test_reads_readme_env_names(clean_env):
    clean_env.setenv("AUTOBRIDGE_ENV", "aws")
    clean_env.setenv("AWS_REGION", "us-east-1")
    clean_env.setenv("AUTOBRIDGE_TABLE_PREFIX", "autobridge_dev_")
    clean_env.setenv("AUTOBRIDGE_DYNAMODB_ENDPOINT", "http://localhost:8001")
    clean_env.setenv("AUTOBRIDGE_INTERNAL_TOKEN", "local-dev-token")
    clean_env.setenv("AUTOBRIDGE_REPAIR_RUNTIME_ARN", "http://agent-runtime:8080")
    clean_env.setenv("AUTOBRIDGE_METER_PORT", "5021")
    s = EnvSettings()
    assert s.env == "aws"
    assert s.aws_region == "us-east-1"
    assert s.table("jobs") == "autobridge_dev_jobs"
    assert s.dynamodb_endpoint == "http://localhost:8001"
    assert s.token() == "local-dev-token"
    assert "local-dev-token" not in repr(s)  # 설정을 로그에 찍어도 토큰은 가려짐
    assert s.repair_runtime_arn == "http://agent-runtime:8080"
    assert s.meter_port == 5021


def test_rejects_unknown_env(clean_env):
    clean_env.setenv("AUTOBRIDGE_ENV", "prod")
    with pytest.raises(ValidationError):
        EnvSettings()


def test_models_yaml_is_the_model_source(clean_env):
    clean_env.setenv("AUTOBRIDGE_READING_MODEL_ID", "ignored")  # 환경 변수로 모델을 바꾸지 않음
    m = get_models()
    assert m.reading.model_id == "global.anthropic.claude-haiku-5-5"
    assert m.interpret.model_id == "global.anthropic.claude-sonnet-5-5"
    assert m.agent.model_id == "global.anthropic.claude-sonnet-5-5"
    assert m.reading.max_tokens > 0
    assert get_settings() is get_settings()


def test_models_yaml_rejects_unknown_keys(tmp_path: Path):
    bad = tmp_path / "models.yaml"
    bad.write_text("reading: {model_id: x, max_tokens: 1, top_k: 5}\n")
    with pytest.raises(ValidationError):
        load_models(bad)


def test_models_yaml_falls_back_to_workdir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """이미지 안: 패키지가 site-packages에 있어도 작업 폴더의 config/models.yaml을 읽음."""
    from autobridge_ai import settings

    (tmp_path / "config").mkdir()
    (tmp_path / "config" / "models.yaml").write_text(settings.models_yaml_path().read_text())
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(
        settings, "_MODELS_YAML_CANDIDATES", (tmp_path / "nope.yaml", Path("config/models.yaml"))
    )
    assert settings.load_models().reading.model_id == "global.anthropic.claude-haiku-5-5"
    monkeypatch.setattr(settings, "_MODELS_YAML_CANDIDATES", (tmp_path / "nope.yaml",))
    with pytest.raises(FileNotFoundError):
        settings.models_yaml_path()


def test_empty_value_means_unset(clean_env):
    clean_env.setenv("AUTOBRIDGE_IOT_ENDPOINT", "")  # .env.example의 빈 칸
    assert EnvSettings().iot_endpoint is None


def test_models_yaml_has_no_temperature():
    """Haiku 5.5 · Sonnet 5.5는 temperature 조절을 거절 → 기본값 사용, inferenceConfig에 키 없음."""
    m = get_models()
    for role in (m.reading, m.interpret, m.agent):
        assert role.temperature is None
        assert role.inference_config() == {"maxTokens": role.max_tokens}


def test_inference_config_includes_temperature_only_when_set(tmp_path: Path):
    path = tmp_path / "models.yaml"
    path.write_text(
        "reading: {model_id: a, max_tokens: 10}\n"
        "interpret: {model_id: b, max_tokens: 20, temperature: 1}\n"
        "agent: {model_id: c, max_tokens: 30}\n"
    )
    m = load_models(path)
    assert "temperature" not in m.reading.inference_config()
    assert m.interpret.inference_config() == {"maxTokens": 20, "temperature": 1}


def test_meter_all_devices_is_local_only(clean_env):
    clean_env.setenv("AUTOBRIDGE_METER_DEVICES", "*")
    assert EnvSettings().meter_device_ids() == ["*"]  # 로컬
    clean_env.setenv("AUTOBRIDGE_ENV", "aws")
    with pytest.raises(ValidationError, match="local"):
        EnvSettings()
    clean_env.setenv("AUTOBRIDGE_METER_DEVICES", " dev_1 , dev_2 ,")
    assert EnvSettings().meter_device_ids() == ["dev_1", "dev_2"]
    clean_env.setenv(
        "AUTOBRIDGE_METER_DEVICES", ","
    )  # SSM 기본값(빈 목록 자리) → 가상 미터 설비 없음
    assert EnvSettings().meter_device_ids() == []


def test_model_price_gives_cost():
    m = get_models().reading
    assert m.cost_usd(1_000_000, 0) == pytest.approx(m.price.input)
