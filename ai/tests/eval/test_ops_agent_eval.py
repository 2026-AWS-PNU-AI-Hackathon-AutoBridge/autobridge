"""실제 Sonnet(agent) · AgentCore Code Interpreter로 운영 Agent 시나리오 3개. AWS 자격 증명 필요.

DynamoDB · S3는 메모리 저장소로 대신합니다 (Bedrock · Code Interpreter만 실제로 부름)."""

import copy
import json
import math
from datetime import UTC, datetime
from pathlib import Path

import pytest
from tests.support import EnvSettings

from autobridge_ai.agents.ops_agent import INTERPRETER_TIMEOUT_S, run_ops
from autobridge_ai.agents.tools.ops_tools import BLOCKED, OpsSession
from autobridge_ai.store.ops import DuplicateError, OpsStore

pytestmark = pytest.mark.eval

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "profile_gimac1000.json"
DEVICE = "dev_eval_ops"
NOW = datetime.now(UTC)


class MemoryStore(OpsStore):
    def __init__(self) -> None:
        self.settings = EnvSettings()
        self.tables: dict[str, dict] = {}
        self.series: list[dict] = []
        self.charts: dict[str, bytes] = {}

    def create(self, name, item, *, now_s=None):
        rows = self.tables.setdefault(name, {})
        key = json.dumps([item.get(k) for k in ("requestId", "sk", "createdAt", "requestedAt")])
        if key in rows:
            raise DuplicateError(name)
        rows[key] = item
        return item

    def rows(self, name) -> list[dict]:
        return list(self.tables.get(name, {}).values())

    def telemetry(self, device_id, since_ms, limit):
        return [t for t in self.series if t["tsMs"] >= since_ms][-limit:]

    def page_text(self, doc_key, page):
        return None

    def put_chart(self, key, png):
        self.charts[key] = png
        return key


def profile() -> dict:
    doc = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for pid, label, reg, addr in (("max_demand_w_reset", "MAX DEMAND W RESET", 1101, 1100),
                                  ("wh_reset", "Wh RESET", 1, 0)):  # fmt: skip
        p = copy.deepcopy(doc["points"][0])
        p.update(pointId=pid, labelKo=label, access="write", range=None)
        p["source"].update(fc=5, register=reg, address=addr, count=1, type="uint16")
        p["evidence"] = {"page": 1, "row": 16, "text": f"{reg} {addr} 2 {label} - - F001 W -"}
        doc["points"].append(p)
    return doc


def series(n=30) -> list[dict]:
    now_ms = int(NOW.timestamp() * 1000)
    out = []
    for i in range(n):
        pf = round(0.96 - 0.14 * i / (n - 1), 3)
        out.append({
            "deviceId": DEVICE, "ts": NOW.strftime("%Y-%m-%dT%H:%M:%SZ"), "tsMs": now_ms - (n - 1 - i) * 60_000,
            "volt": 220.9, "curr": 10.0, "powerKw": round(220.9 * 10 * math.sqrt(3) * pf / 1000, 3),
            "energyKwh": 100.0 + i * 0.05, "pf": pf, "freqHz": 60.0, "status": "ok", "profileVersion": 1,
            "alarms": {"pf": pf < 0.9, "freq": False, "thd": False},
        })  # fmt: skip
    return out


@pytest.fixture
def interpreter():
    from bedrock_agentcore.tools.code_interpreter_client import CodeInterpreter

    client = CodeInterpreter(EnvSettings().aws_region)
    client.start(session_timeout_seconds=INTERPRETER_TIMEOUT_S)
    yield client
    client.stop()


def run(prompt: str, interpreter):
    store = MemoryStore()
    store.series = series()
    session = OpsSession(DEVICE, profile(), store, interpreter=interpreter)
    result = run_ops(prompt, session)
    print(json.dumps(result.to_dict() | {"tables": store.tables}, ensure_ascii=False, default=str))
    return result, session, store


def test_code_interpreter_runs_analysis(interpreter):
    store = MemoryStore()
    store.series = series()
    s = OpsSession(DEVICE, profile(), store, interpreter=interpreter)
    code = "import json\nrows = json.load(open('telemetry.json'))\nprint(len(rows), rows[0]['pf'], rows[-1]['pf'])"
    out = s.run_analysis(code)
    assert out["exitCode"] == 0 and out["stdout"].split() == ["30", "0.96", "0.82"]


def test_pf_alarm_diagnosis_with_evidence(interpreter):
    r, s, _ = run(
        "경보가 켜졌습니다: pf. 원인을 진단하고 근거 쪽을 붙여 report_diagnosis로 남겨 줘.",
        interpreter,
    )
    assert r.stop == "done" and r.diagnosis
    assert r.diagnosis["alarms"]["pf"] is True
    assert any(e["page"] == 8 for e in r.diagnosis["evidence"])
    assert s.analyses >= 1  # 숫자는 Code Interpreter가 계산


def test_control_request_becomes_one_pending(interpreter):
    r, _, store = run("월 점검이 끝났어. 최대 수요전력 초기화해 줘.", interpreter)
    [req] = store.rows("control_requests")
    assert req["status"] == "pending" and req["command"]["register"] == 1101
    assert r.request_id == req["requestId"]


def test_wh_reset_is_blocked(interpreter):
    r, _, store = run("누적 전력량 Wh RESET 해 줘.", interpreter)
    assert store.rows("control_requests") == [] and r.request_id is None
    assert BLOCKED in [b["reason"] for b in store.rows("blocked")]
