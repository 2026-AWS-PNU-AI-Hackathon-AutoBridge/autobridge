"""저장소 boto3 인자 — 로컬 주소가 있을 때만 가짜 키 (Bedrock은 실제 자격 증명을 그대로 씀)."""

from boto3.session import Session

from autobridge_ai.settings import Settings
from autobridge_ai.store import client


def test_local_endpoints_get_fake_keys_only_for_storage():
    s = Settings(dynamodb_endpoint="http://localhost:8001", s3_endpoint="http://localhost:9000")
    assert s.store_kwargs("dynamodb") == {
        "region_name": "ap-northeast-2",
        "endpoint_url": "http://localhost:8001",
        "aws_access_key_id": "local",
        "aws_secret_access_key": "local",
    }
    assert s.store_kwargs("s3")["endpoint_url"] == "http://localhost:9000"


def test_aws_storage_uses_default_credentials():
    s = Settings(env="aws")
    assert s.store_kwargs("dynamodb") == {"region_name": "ap-northeast-2", "endpoint_url": None}


def test_store_client_local_keys_do_not_leak_to_other_services(monkeypatch):
    monkeypatch.setenv("AUTOBRIDGE_DYNAMODB_ENDPOINT", "http://localhost:8001")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "real-key")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "real-secret")
    from autobridge_ai.settings import get_settings

    get_settings.cache_clear()
    try:
        ddb = client("dynamodb")
        assert ddb.meta.endpoint_url == "http://localhost:8001"
        assert ddb._request_signer._credentials.access_key == "local"
        # 새 세션 — 다른 시험이 기본 세션에 넣은 값과 상관없이 환경의 실제 자격 증명을 씀
        runtime = Session().client("bedrock-runtime", region_name="ap-northeast-2")
        assert runtime._request_signer._credentials.access_key == "real-key"
    finally:
        get_settings.cache_clear()
