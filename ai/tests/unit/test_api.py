"""ai-api — 내부 토큰 · Problem 오류 · 운영 설정."""

from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from tests.support import EnvSettings

from autobridge_ai.api import main
from autobridge_ai.api.services import ApiError, Services
from autobridge_ai.settings import get_settings

BODY = {"docKey": "d", "request": "r"}
TOKEN = {"X-Internal-Token": "test-token"}


class Unwired:
    """부르면 501 — 토큰 검사만 보는 시험의 서비스 자리."""

    def __getattr__(self, name: str):
        def call(*_: object, **__: object):
            raise ApiError(501, "INTERNAL", "시험용 빈 서비스입니다.")

        return call


def _client(**kw) -> TestClient:
    services = Services(*(kw.get(n, Unwired()) for n in Services.__dataclass_fields__))
    return TestClient(main.create_app(services), raise_server_exceptions=False)


def test_token_rules(api_env):
    http = _client()
    res = http.post("/v1/interpret", json=BODY, headers=TOKEN)
    assert (res.status_code, res.json()["code"]) == (501, "INTERNAL")  # 토큰은 통과
    assert res.headers["content-type"] == "application/problem+json"
    res = http.post("/v1/interpret", json=BODY, headers={"X-Internal-Token": "wrong"})
    assert (res.status_code, res.json()["code"]) == (401, "UNAUTHENTICATED")
    api_env.delenv("AUTOBRIDGE_INTERNAL_TOKEN")
    get_settings.cache_clear()
    assert http.post("/v1/interpret", json=BODY).status_code == 501  # 로컬 · 토큰 없음 → 통과
    api_env.setenv("AUTOBRIDGE_ENV", "aws")
    get_settings.cache_clear()
    res = http.post("/v1/interpret", json=BODY, headers={"X-Internal-Token": ""})
    assert (res.status_code, res.json()["code"]) == (401, "UNAUTHENTICATED")  # 운영은 닫힘


def test_production_needs_token_and_hides_local_routes(api_env):
    """운영(env=aws): 토큰이 없으면 시작하지 않고, 문서 경로 · I7 로컬 파이프라인은 없는 경로(404)."""
    api_env.setenv("AUTOBRIDGE_ENV", "aws")
    api_env.delenv("AUTOBRIDGE_INTERNAL_TOKEN")
    get_settings.cache_clear()
    with pytest.raises(RuntimeError, match="INTERNAL_TOKEN"):
        _client()
    api_env.setenv("AUTOBRIDGE_INTERNAL_TOKEN", "test-token")
    get_settings.cache_clear()
    http = _client()
    assert http.get("/docs").status_code == 404 and http.get("/openapi.json").status_code == 404
    req = {"jobId": "job_1", "entry": "full", "fault": None}
    res = http.post("/v1/local/pipeline", json=req, headers=TOKEN)
    assert (res.status_code, res.json()["code"]) == (404, "NOT_FOUND")


def test_env_defaults_to_production(clean_env):
    """설정이 비면 운영으로 본다 (fail-closed) — 로컬은 .env · compose가 local을 넣음."""
    clean_env.delenv("AUTOBRIDGE_ENV")

    assert EnvSettings().env == "aws"


def test_errors_keep_request_id(api_env):
    http = _client(interpreter=SimpleNamespace(interpret=lambda req: 1 / 0))
    res = http.post("/v1/interpret", json=BODY, headers={"X-Internal-Token": "test-token"})
    assert (res.status_code, res.json()["code"]) == (500, "INTERNAL")
    assert "division" not in res.text and res.json()["requestId"] == res.headers["X-Request-Id"]
    res = http.post("/v1/interpret", json={}, headers={"X-Request-Id": "r-1", "X-Internal-Token": "test-token"})  # fmt: skip
    assert (res.status_code, res.json()["requestId"]) == (400, "r-1")
    assert "docKey" in res.json()["detail"]
    assert http.get("/v1/none", headers={"X-Internal-Token": "test-token"}).json()["code"] == "NOT_FOUND"  # fmt: skip
