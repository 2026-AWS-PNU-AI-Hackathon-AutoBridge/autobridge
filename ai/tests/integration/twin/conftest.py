import socket

import pytest


@pytest.fixture
def free_port() -> int:
    """임의의 빈 포트 (실제 소켓 서버용)."""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class MemoryShadow:
    """시험용 twin Shadow (meter.main.TwinShadow 모양) — 메모리에 desired · reported를 둡니다."""

    def __init__(self) -> None:
        self.state: dict[str, dict | None] = {"desired": None, "reported": None}

    def desired(self) -> dict | None:
        return self.state["desired"]

    def report(self, reported: dict) -> None:
        self.state["reported"] = reported


@pytest.fixture
def shadow() -> MemoryShadow:
    """빈 메모리 Shadow."""
    return MemoryShadow()
