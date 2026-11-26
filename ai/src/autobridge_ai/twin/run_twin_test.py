"""run_twin_test — 시나리오마다 새 가상 미터로 24항목(핵심 값 4개 × 시나리오 6종) 시험 (docs/ai/features/twin-test.md 6-4절)."""

from __future__ import annotations

import math
import socket
import time
from collections.abc import Callable, Iterator, Sequence
from contextlib import AbstractContextManager, contextmanager
from dataclasses import dataclass, field
from functools import partial

from pymodbus.client import ModbusTcpClient
from pymodbus.exceptions import ModbusException

from autobridge_ai.meter.main import MeterServer
from autobridge_ai.twin.adapter import PointRead, ReadError, ReadFn, read_points
from autobridge_ai.twin.meter_model import MeterModel
from autobridge_ai.twin.scenarios import ROUNDS, Scenario

CORE_POINTS = ("volt_avg", "curr_avg", "power_active_total", "energy_active_import")
TRUTH_REL_TOL = 1e-3
PHYSICS_TOL = 0.10  # 전력 ≈ 3 × 상전압 × 전류 × 역률, ±10% 넘으면 경고
PF_REF = 0.95
TIMEOUT_S = 1.0
COST = {"costUsd": 0.0}  # AI를 부르지 않음
CHECKS = ("range", "truth", "physics")  # 검사별로 하나라도 걸렸는지 → 계약 DetectRow

# 가상 미터 하나에 붙어 읽기 함수를 주는 연결 (모델, slaveId) → 컨텍스트 관리자
Link = Callable[[MeterModel, int], AbstractContextManager[ReadFn]]


@dataclass
class Item:
    scenario: str
    point_id: str
    failure: str | None = None  # range · truth · comm (처음 실패한 라운드)
    read: float | None = None


@dataclass
class TwinTestResult:
    items: list[Item] = field(default_factory=list)
    probes: list[Item] = field(default_factory=list)  # 오류 응답 확인 실패 (read = 받은 예외 코드)
    scenarios: list[dict] = field(default_factory=list)  # 계약 Scenario
    caught: dict[str, bool] = field(default_factory=lambda: dict.fromkeys(CHECKS, False))

    @property
    def passed(self) -> int:
        return sum(item.failure is None for item in self.items)

    @property
    def ok(self) -> bool:
        return self.passed == len(self.items) and not self.probes

    @property
    def summary(self) -> str:
        total, failed = len(self.items), len(self.items) - self.passed
        text = f"{total}항목 통과" if not failed else f"{total}항목 중 {failed} 실패"
        return text + (f" · 오류 응답 확인 {len(self.probes)} 실패" if self.probes else "")

    def for_agent(self) -> dict:
        """실패 종류와 읽은 값만 — 기대값 · 차이 비율은 넣지 않습니다."""
        failed = [
            {"scenario": i.scenario, "pointId": i.point_id, "kind": i.failure, "read": i.read}
            for i in [*self.items, *self.probes]
            if i.failure
        ]
        return {
            "summary": self.summary,
            "passed": self.passed,
            "total": len(self.items),
            "failed": failed,
        }


def _free_port(host: str) -> int:
    with socket.socket() as sock:
        sock.bind((host, 0))
        return sock.getsockname()[1]


def _start_meter(model, host: str, tries: int = 3) -> tuple[MeterServer, int]:
    """빈 포트를 골라 가상 미터를 띄움. 고른 뒤 다른 프로세스가 먼저 잡으면(드묾) 다른 포트로 다시."""
    for attempt in range(tries):
        port = _free_port(host)
        server = MeterServer(model, host, port)
        try:
            return server.start(), port
        except OSError:
            server.stop()
            if attempt == tries - 1:
                raise
    raise RuntimeError("unreachable")  # pragma: no cover


@contextmanager
def modbus_link(model: MeterModel, slave_id: int, *, host: str = "127.0.0.1") -> Iterator[ReadFn]:
    """실제 Modbus TCP 서버로 띄운 가상 미터에 붙는다 (운영 · 통합 시험). 통신 지연 · 응답 없음도 그대로 겪는다."""
    server, port = _start_meter(model, host)
    with server, ModbusTcpClient(host, port=port, timeout=TIMEOUT_S, retries=1) as client:
        yield modbus_reader(client, slave_id)


@contextmanager
def direct_link(model: MeterModel, slave_id: int) -> Iterator[ReadFn]:
    """같은 프로세스에서 모델 레지스터를 바로 읽는다 (단위 시험용).

    값 · Modbus 예외 코드 · 응답 없음은 Modbus TCP와 같게 내지만 소켓 · 통신 지연은 없다. 그래서 통신 지연
    시나리오도 바로 끝난다. 통신 자체를 보는 시험은 `modbus_link`를 쓴다."""
    del slave_id  # 모델 하나만 있으므로 장치 번호는 보지 않는다

    def read(fc: int, address: int, count: int) -> list[int]:
        if model.comm == "no_response":
            raise ReadError()
        words = model.read(fc, address, count)
        if isinstance(words, int):
            raise ReadError(words)
        return words

    yield read


def modbus_reader(client: ModbusTcpClient, device_id: int) -> ReadFn:
    def read(fc: int, address: int, count: int) -> list[int]:
        call = client.read_holding_registers if fc == 3 else client.read_input_registers
        try:
            response = call(address, count=count, device_id=device_id)
        except ModbusException as exc:
            raise ReadError() from exc
        if response.isError():
            raise ReadError(response.exception_code)
        return list(response.registers)

    return read


def _check(point: dict, got: PointRead, truth: float) -> tuple[bool, bool]:
    """(범위 맞음, 참값 맞음). 범위는 칸 값(raw)을 매뉴얼 범위와 비교합니다."""
    lo, hi = point["range"] if len(point["range"]) == 2 else (-math.inf, math.inf)
    in_range = got.raw is not None and math.isfinite(got.raw) and lo <= got.raw <= hi
    same = got.value is not None and math.isclose(
        got.value, truth, rel_tol=TRUTH_REL_TOL, abs_tol=1e-3
    )
    return in_range, same


def _physics_warn(reads: dict[str, PointRead]) -> bool:
    v, i, p = (reads[k].value if k in reads else None for k in CORE_POINTS[:3])
    if v is None or i is None or p is None:
        return False
    est = 3 * v * i * PF_REF / 1000
    return not (math.isfinite(est) and est > 0 and abs(p - est) <= PHYSICS_TOL * est)


def _run_scenario(
    profile: dict, scenario: Scenario, rounds: int, link: Link, out: TwinTestResult
) -> None:
    points = {p["pointId"]: p for p in profile["points"]}
    items = {pid: Item(scenario.name, pid) for pid in CORE_POINTS if pid in points}
    started, model = time.monotonic(), scenario.build()
    with link(model, profile["connection"]["slaveId"]) as read:
        for rnd in range(rounds):
            scenario.prepare(model, rnd)
            reads = read_points(read, profile)
            truth = model.truth()
            for pid, item in items.items():
                got = reads[pid]
                fits, same = _check(points[pid], got, truth[pid])
                if got.error is None:
                    out.caught["range"] |= not fits
                    out.caught["truth"] |= not same
                kind = "comm" if got.error else "range" if not fits else None if same else "truth"
                if kind and item.failure is None:
                    item.failure, item.read = kind, got.value
            out.caught["physics"] |= _physics_warn(reads)
        if scenario.probe:
            fc, address, code = scenario.probe
            try:
                read(fc, address, 2)
                got_code = None  # 오류가 와야 하는데 값이 옴
            except ReadError as exc:
                got_code = exc.code
            if got_code != code:
                out.probes.append(Item(scenario.name, "probe", "comm", got_code))
    out.items.extend(items.values())
    failed = any(i.failure for i in [*items.values(), *out.probes] if i.scenario == scenario.name)
    result = "fail" if failed else "site_check" if scenario.site_check else "pass"
    elapsed = round(time.monotonic() - started, 3)
    out.scenarios.append({"name": scenario.name, "result": result, "elapsedS": elapsed} | COST)


def run_twin_test(
    profile: dict,
    scenarios: Sequence[Scenario] | None = None,
    rounds: int = ROUNDS,
    host: str = "127.0.0.1",
    link: Link | None = None,
) -> TwinTestResult:
    """프로파일(ProfileDoc, camelCase dict)을 시나리오마다 시험합니다. 매뉴얼에 없는 핵심 값은 빼고 있는 것만
    시험하고(장비마다 평균 전류 · 전력이 없기도 함 — 프로파일 REQUIRED 확인 필요), 하나도 없으면 ValueError.
    시나리오를 주지 않으면 GIMAC1000 장비는 GIMAC1000 가상 미터 6종, 그 밖의 장비는 일반 가상 미터 3종
    (twin/generic.py — 프로파일 자체 일관성만, 결과는 site_check). link를 주지 않으면 host에 Modbus TCP 서버를 띄운다."""
    if not set(CORE_POINTS) & {p["pointId"] for p in profile["points"]}:
        raise ValueError(f"핵심 값이 프로파일에 하나도 없습니다: {list(CORE_POINTS)}")
    # 시험은 핵심 값 4개(+ 그 Giga 카운터)만 봄 — 실제 매뉴얼 프로파일(GIMAC 332포인트)을 라운드마다 모두 읽으면
    # 통신 지연 시나리오만 50초가 걸려 수리 1회 상한(120초)을 시험 두 번이 다 쓴다
    core = profile | {"points": [p for p in profile["points"] if p["pointId"] in CORE_POINTS]}
    if scenarios is None:
        from autobridge_ai.twin.generic import twin_scenarios

        scenarios = twin_scenarios(profile)
    link = link or partial(modbus_link, host=host)
    result = TwinTestResult()
    for scenario in scenarios:
        _run_scenario(core, scenario, rounds, link, result)
    return result
