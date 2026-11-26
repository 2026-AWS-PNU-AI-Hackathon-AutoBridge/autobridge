"""게이트웨이 프로세스 — `python -m autobridge_ai.edge.main` (HTTP :8090 + 폴링 스레드, docs/ai/features/edge-meter.md).

HTTP는 /health · /identify(I5 장치 식별, 43번) · /local/shadow(로컬 모드에서 backend가 Shadow 대신 부름).
폴링 · 명령 실행은 gateway.Gateway, Shadow 사본은 shadows, 발행은 publish.
AUTOBRIDGE_IOT_MODE=aws면 IoT Core(MQTT over WSS · SigV4), local이면 DynamoDB에 직접 쓴다.
"""

from __future__ import annotations

import hmac
import ipaddress
import logging
import socket
import threading
from contextlib import asynccontextmanager
from typing import Literal

import uvicorn
from fastapi import FastAPI, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ValidationError
from pymodbus.client import ModbusTcpClient
from pymodbus.exceptions import ModbusException
from pymodbus.pdu.mei_message import ReadDeviceInformationResponse

from autobridge_ai import CONTRACT_VERSION, build_version
from autobridge_ai.api import problem as problems
from autobridge_ai.api.problem import problem
from autobridge_ai.contracts.internal_models import Health, IdentifyRequest, Status
from autobridge_ai.contracts.message_models import ShadowTwinDesired
from autobridge_ai.edge.gateway import TIMEOUT_S, Gateway, build_gateway
from autobridge_ai.edge.shadows import SHADOW_NAMES
from autobridge_ai.logs import configure_logging
from autobridge_ai.settings import Settings, get_settings
from autobridge_ai.twin.adapter import ReadError

log = logging.getLogger(__name__)

PORT = 8090


def identify(host: str, port: int, slave_id: int) -> dict:
    """Modbus 43번(0x2B/0x0E) 기본 객체 0 · 1 · 2 → vendor · model · version."""
    with ModbusTcpClient(host, port=port, timeout=2 * TIMEOUT_S, retries=0) as client:
        response = client.read_device_information(read_code=1, object_id=0, device_id=slave_id)
    if response.isError() or not isinstance(response, ReadDeviceInformationResponse):
        raise ReadError(response.exception_code)
    info = {k: v.decode() for k, v in response.information.items()}
    return {"vendor": info[0], "model": info[1], "version": info[2], "method": "modbus_43"}


def identify_target_ok(settings: Settings, host: str, port: int) -> bool:
    """운영에서 /identify가 두드릴 수 있는 곳 — 사설 · 루프백 주소와 설정한 Modbus 포트만.
    토큰을 가진 내부 호출자라도 VPC 밖 · 다른 서비스 포트를 훑지 못하게. 로컬은 제한 없음."""
    if settings.is_local:
        return True
    if port not in settings.identify_port_list():
        return False
    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)}
    except OSError:
        return False
    return bool(addresses) and all(
        (ip := ipaddress.ip_address(a)).is_private or ip.is_loopback for a in addresses
    )


class ShadowUpdate(BaseModel):
    """/local/shadow 요청 — IoT UpdateThingShadow와 같은 모양 ({"state": {"desired" | "reported": …}})."""

    state: dict[Literal["desired", "reported"], dict | None]


def create_app(gateway: Gateway) -> FastAPI:
    settings = gateway.settings
    if not settings.is_local and settings.token() is None:
        raise RuntimeError("운영(AUTOBRIDGE_ENV=aws)에는 AUTOBRIDGE_INTERNAL_TOKEN이 필요합니다")

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        stop = threading.Event()
        worker = threading.Thread(target=gateway.run, args=(stop,), daemon=True)
        worker.start()
        yield
        stop.set()
        worker.join(5)

    local = settings.is_local  # 운영은 OpenAPI 문서 경로를 닫는다
    app = FastAPI(
        title="autobridge edge-gateway",
        version=CONTRACT_VERSION,
        lifespan=lifespan,
        docs_url="/docs" if local else None,
        redoc_url="/redoc" if local else None,
        openapi_url="/openapi.json" if local else None,
    )
    problems.install(app, "게이트웨이")

    @app.middleware("http")
    async def internal_token(request: Request, call_next):
        token = settings.token()
        sent = request.headers.get("X-Internal-Token", "")
        if token and request.url.path != "/health" and not hmac.compare_digest(sent, token):
            return problem(request, 401, "UNAUTHORIZED", "내부 토큰이 맞지 않습니다.", "")
        return await call_next(request)

    @app.get("/health")
    def health() -> dict:
        return Health(
            status=Status.ok, version=build_version(), contract=CONTRACT_VERSION
        ).model_dump()

    @app.post("/identify")
    def identify_device(body: IdentifyRequest, request: Request):
        conn = body.connection
        host, port, slave_id = conn.host, conn.port, conn.slave_id
        if host is None or port is None or slave_id is None:
            detail = "connection.host · port · slaveId가 필요합니다."
            return problem(request, 400, "VALIDATION_FAILED", "식별할 수 없는 주소입니다.", detail)
        if not identify_target_ok(settings, host, port):
            detail = "사설 주소 · Modbus 포트만 식별합니다."
            return problem(request, 400, "VALIDATION_FAILED", "식별할 수 없는 주소입니다.", detail)
        try:
            return identify(host, port, slave_id)
        except (ReadError, ModbusException, KeyError) as exc:
            log.info("장치 식별 실패 %s:%s — %s", conn.host, conn.port, exc)
            return problem(
                request, 409, "DEVICE_OFFLINE", "설비가 장치 식별에 답하지 않습니다.", ""
            )

    def shadow_target(request: Request, thing_name: str | None, name: str) -> JSONResponse | None:
        if settings.iot_mode != "local":
            return problem(
                request, 404, "NOT_FOUND", "로컬 모드가 아닙니다.", "IoT Shadow를 쓰세요."
            )
        if (thing_name is not None and not thing_name.startswith("autobridge-")) or (
            name not in SHADOW_NAMES
        ):
            detail = f"thingName=autobridge-*, name ∈ {sorted(SHADOW_NAMES)}"
            return problem(request, 400, "VALIDATION_FAILED", "Shadow 이름이 틀립니다.", detail)
        return None

    @app.get("/local/shadow")
    def get_shadow(
        request: Request, thing_name: str | None = Query(None, alias="thingName"), name: str = ""
    ):
        if error := shadow_target(request, thing_name, name):
            return error
        if thing_name is None:  # 목록 — 가상 미터가 twin을 따라갈 때
            return {"items": gateway.shadows.items(name)}
        return {"state": gateway.shadows.get(thing_name, name)}

    @app.post("/local/shadow")
    def update_shadow(
        body: ShadowUpdate,
        request: Request,
        thing_name: str = Query(alias="thingName"),
        name: str = "",
    ):
        if error := shadow_target(request, thing_name, name):
            return error
        if "reported" in body.state and name != "twin":  # config · command reported는 게이트웨이만
            detail = "reported는 twin(가상 미터)만 HTTP로 씁니다."
            return problem(request, 400, "VALIDATION_FAILED", "reported를 쓸 수 없습니다.", detail)
        if name == "twin" and (desired := body.state.get("desired")) is not None:
            try:  # 계약 ShadowTwinDesired (alarmBits 0~65535 · rampMs 0~600000 포함)
                ShadowTwinDesired.model_validate(desired)
            except ValidationError as exc:
                detail = "; ".join(
                    f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()
                )
                return problem(
                    request, 400, "VALIDATION_FAILED", "twin desired가 계약과 다릅니다.", detail
                )
        return {"state": gateway.shadows.update(thing_name, name, body.state)}

    @app.delete("/local/shadow")
    def delete_shadow(request: Request, thing_name: str = Query(alias="thingName")):
        """설비의 Shadow를 모두 지우고 그 설비를 더 읽지 않음 — 시험이 만든 설비 정리."""
        if error := shadow_target(request, thing_name, "config"):
            return error
        gone = gateway.shadows.delete(thing_name)
        if device := gateway.devices.pop(thing_name.removeprefix("autobridge-"), None):
            device.client.close()
        return {"deleted": gone}

    return app


def main() -> None:
    configure_logging()
    app = create_app(build_gateway(get_settings()))
    host = "0.0.0.0"  # noqa: S104 — 컨테이너 안에서 받음
    uvicorn.run(app, host=host, port=PORT, log_config=None, timeout_graceful_shutdown=10)


if __name__ == "__main__":
    main()
