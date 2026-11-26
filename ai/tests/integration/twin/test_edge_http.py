"""게이트웨이 HTTP — /health · /identify(43번) · /local/shadow · 내부 토큰."""

from fastapi.testclient import TestClient
from pydantic import SecretStr
from tests.support import EnvSettings

from autobridge_ai import CONTRACT_VERSION
from autobridge_ai.edge import gateway as edge_gw
from autobridge_ai.edge import main as edge_main
from autobridge_ai.edge import shadows as edge_sh
from autobridge_ai.meter.main import MeterServer
from autobridge_ai.twin.meter_model import MeterModel

THING = "autobridge-dev_01JD3S1A2B3C4D5E6F7G8H9J0K"
CONNECTION = {
    "transport": "modbus_tcp",
    "host": "127.0.0.1",
    "port": 5020,
    "slaveId": 1,
    "baud": None,
    "parity": None,
    "deviceInstance": None,
    "pollMs": 1000,
}


def client(**settings) -> TestClient:
    config = EnvSettings(**settings)
    gateway = edge_gw.Gateway(config, edge_sh.Shadows(), None, None, set)
    return TestClient(edge_main.create_app(gateway))


def test_health(clean_env):
    with client() as http:  # lifespan: 폴링 스레드를 띄우고 멈춤
        response = http.get("/health")
    assert response.json() == {"status": "ok", "version": "0.1.0", "contract": CONTRACT_VERSION}


def test_identify_43_and_offline(clean_env, free_port):
    http = client()
    body = {"connection": CONNECTION | {"port": free_port}}
    with MeterServer(MeterModel(), port=free_port):
        response = http.post("/identify", json=body)
    assert response.json() == {
        "vendor": "LS ELECTRIC",
        "model": "GIMAC1000",
        "version": "virtual-1.0",
        "method": "modbus_43",
    }
    response = http.post("/identify", json=body, headers={"X-Request-Id": "req-1"})
    assert response.status_code == 409
    assert response.headers["content-type"] == "application/problem+json"
    problem = response.json()
    assert (problem["code"], problem["requestId"], problem["instance"]) == (
        "DEVICE_OFFLINE",
        "req-1",
        "/identify",
    )


def test_local_shadow_desired_then_reported(clean_env):
    http = client()
    params = {"thingName": THING, "name": "config"}
    desired = {"profileId": "p", "profileVersion": 1, "s3Key": "k", "connection": CONNECTION}
    response = http.post("/local/shadow", params=params, json={"state": {"desired": desired}})
    stored = desired | {"connection": {k: v for k, v in CONNECTION.items() if v is not None}}
    assert response.json() == {"state": {"desired": stored, "reported": None}}  # null 칸은 지움
    assert http.get("/local/shadow", params=params).json()["state"]["desired"] == stored
    bad = http.get("/local/shadow", params={"thingName": "other", "name": "config"})
    assert (bad.status_code, bad.json()["code"]) == (400, "VALIDATION_FAILED")
    reported = http.post("/local/shadow", params=params, json={"state": {"reported": {}}})
    assert (reported.status_code, reported.json()["code"]) == (400, "VALIDATION_FAILED")  # twin만


def test_local_shadow_delete_removes_all_named_shadows(clean_env):
    """시험이 만든 설비 정리: 그 설비의 config · twin Shadow를 모두 지움 (다른 설비는 그대로)."""
    http = client()
    desired = {"profileId": "p", "profileVersion": 1, "s3Key": "k", "connection": CONNECTION}
    for thing in (THING, "autobridge-dev_keep"):
        http.post("/local/shadow", params={"thingName": thing, "name": "config"}, json={"state": {"desired": desired}})  # fmt: skip
    gone = http.delete("/local/shadow", params={"thingName": THING})
    assert gone.json() == {"deleted": 1}
    assert http.get("/local/shadow", params={"thingName": THING, "name": "config"}).json() == {"state": {"desired": None, "reported": None}}  # fmt: skip
    kept = http.get("/local/shadow", params={"thingName": "autobridge-dev_keep", "name": "config"})
    assert kept.json()["state"]["desired"]["profileId"] == "p"
    assert http.delete("/local/shadow", params={"thingName": "other"}).status_code == 400


def test_local_twin_desired_checked_and_reported_kept(clean_env):
    """v1.6: twin desired는 계약 ShadowTwinDesired로 검사 (alarmBits · rampMs 범위), reported 새 칸은 그대로."""
    http = client()
    params = {"thingName": THING, "name": "twin"}
    alarms = {"pf": True, "freq": False, "thd": False}
    for bad in ({"volt": 230.0, "alarms": alarms, "alarmBits": 70_000},
                {"volt": 230.0, "alarms": alarms, "rampMs": -1}, {"volt": "x", "alarms": alarms}, {"volt": 230.0}):  # fmt: skip
        response = http.post("/local/shadow", params=params, json={"state": {"desired": bad}})
        assert (response.status_code, response.json()["code"]) == (400, "VALIDATION_FAILED"), bad
    desired = {"volt": 230.0, "alarms": alarms, "alarmBits": 8 | 1, "rampMs": 5000}
    ok = http.post("/local/shadow", params=params, json={"state": {"desired": desired}})
    assert ok.json()["state"]["desired"] == desired
    reported = {"volt": 221.0, "alarms": alarms, "alarmBits": 9, "baseVolt": 220.9, "appliedAt": "2026-11-21T05:10:03Z"}  # fmt: skip
    http.post("/local/shadow", params=params, json={"state": {"reported": reported}})
    assert http.get("/local/shadow", params=params).json()["state"] == {"desired": desired, "reported": reported}  # fmt: skip


def test_local_shadow_only_in_local_mode_and_token(clean_env):
    params = {"thingName": THING, "name": "command"}
    assert client(iot_mode="aws").get("/local/shadow", params=params).status_code == 404
    http = client(internal_token="local-dev-token")
    assert http.get("/health").status_code == 200
    assert http.get("/local/shadow", params=params).status_code == 401
    ok = http.get("/local/shadow", params=params, headers={"X-Internal-Token": "local-dev-token"})
    assert ok.json() == {"state": {"desired": None, "reported": None}}


def test_production_gateway_needs_token_and_limits_identify(clean_env, free_port):
    """운영(env=aws): 토큰이 없으면 시작하지 않음. /identify는 사설 주소 · 설정 포트만 (VPC 밖 · 다른 포트 거절)."""
    import pytest

    with pytest.raises(RuntimeError, match="INTERNAL_TOKEN"):
        client(env="aws")
    http = client(env="aws", internal_token="t")
    headers = {"X-Internal-Token": "t"}
    for host, port in (("8.8.8.8", 502), ("127.0.0.1", free_port)):
        body = {"connection": CONNECTION | {"host": host, "port": port}}
        res = http.post("/identify", json=body, headers=headers)
        assert (res.status_code, res.json()["code"]) == (400, "VALIDATION_FAILED"), host
    assert http.get("/docs", headers=headers).status_code == 404
    assert edge_main.identify_target_ok(EnvSettings(env="aws", internal_token=SecretStr("t")), "10.0.3.21", 502)  # fmt: skip


def test_framework_errors_are_problems_with_request_id(clean_env):
    """틀린 본문 · 없는 경로 · 빠진 연결 칸도 ai-api와 같은 Problem(400 · 404)이고 X-Request-Id가 붙는다."""
    http = client()
    headers = {"X-Request-Id": "r-1"}
    bad = http.post("/identify", json={"connection": {"host": "x"}}, headers=headers)
    assert (bad.status_code, bad.json()["code"], bad.json()["requestId"]) == (400, "VALIDATION_FAILED", "r-1")  # fmt: skip
    assert bad.headers["content-type"] == "application/problem+json"
    assert bad.headers["X-Request-Id"] == "r-1"
    missing = http.post("/identify", json={"connection": CONNECTION | {"host": None}})
    assert (missing.status_code, missing.json()["code"]) == (400, "VALIDATION_FAILED")
    gone = http.get("/nope")
    assert (gone.status_code, gone.json()["code"]) == (404, "NOT_FOUND")
    assert gone.headers["X-Request-Id"] == gone.json()["requestId"]
