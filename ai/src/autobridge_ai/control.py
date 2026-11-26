"""제어 허용 · 차단 규칙과 Telemetry 칸 — 게이트웨이 · 운영 Agent · 경보 Lambda가 같은 규칙을 쓴다.

Modbus · MQTT · HTTP 서버를 끌어오지 않는 순수 모듈이라 Lambda · Agent 콜드 스타트에 부담이 없다.
"""

from __future__ import annotations

from autobridge_ai.twin.meter_model import WRITE_COILS

COIL_ON = 0xFF00  # 5번 명령 켜기 (65280)
BLOCKED = {"WH RESET"}  # 허용 목록(access=write)에 있어도 쓰지 않음 — 누적 전력량을 지움
BLOCKED_COILS = {a for a, n in WRITE_COILS.items() if n == "WH_RESET"}  # 같은 명령의 칸 주소
# 지원하는 칸: MAX DEMAND W RESET(1100)뿐 — 다시 읽어 maxDemandW로 확인할 수 있는 명령
SUPPORTED_COILS = {a for a, n in WRITE_COILS.items() if n == "MAX_DEMAND_W_RESET"}

# Telemetry 칸 ← 표준 포인트 (core/dictionary 이름)
FIELDS = {
    "volt": "volt_avg",
    "curr": "curr_avg",
    "powerKw": "power_active_total",
    "energyKwh": "energy_active_import",
    "pf": "pf_total",
    "freqHz": "freq",
}


def _upper_words(text: str) -> str:
    return " ".join(text.upper().replace("_", " ").split())


def blocked(point: dict, command: dict) -> bool:
    """차단 목록: 요청 이름 · 포인트 ID · 이름 · 근거 글(밑줄 · 공백 · 대소문자 무시) 또는 칸 주소로 판단한다."""
    evidence = (point.get("evidence") or {}).get("text")
    texts = (command.get("name"), point.get("pointId"), point.get("labelKo"), evidence)
    if any(word in _upper_words(t) for t in texts if t is not None for word in BLOCKED):
        return True
    source = point.get("source") or {}
    return source.get("address") in BLOCKED_COILS


def allowed(profile: dict | None, command: dict | None) -> bool:
    """쓰기 허용 — backend control/AllowList.java와 같은 규칙 (공용 사례: docs/contracts/control-allowlist.cases.json).

    5번 명령 켜기(65280) · 지원하는 칸(1100) · 프로파일에 같은 address · register의 access=write 5번 포인트가 있고,
    그 포인트가 차단 목록 밖일 때만 허용한다. 프로파일에 쓰기 포인트가 없으면 아무것도 쓰지 않는다 (기본은 읽기 전용)."""
    if not profile or not command:
        return False
    address, register = command.get("address"), command.get("register")
    if address is None or register is None:
        return False
    if command.get("fc") != 5 or command.get("value") != COIL_ON:
        return False
    if address not in SUPPORTED_COILS:
        return False
    points = [
        p
        for p in profile.get("points") or []
        if p
        and p.get("access") == "write"
        and (p.get("source") or {}).get("fc") == 5
        and (p["source"].get("address"), p["source"].get("register")) == (address, register)
    ]
    return bool(points) and not any(blocked(p, command) for p in points)
