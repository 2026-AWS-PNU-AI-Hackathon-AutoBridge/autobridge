"""운영 Agent 도구 몸통 — 모두 코드 (docs/ai/features/ops-agent.md 6절). Agent에는 쓰기 도구가 없다.

propose_control은 허용 목록(access=write · 5번 명령)과 차단 목록을 코드로 검사하고, 통과하면
"승인 대기"(pending) 요청 1건만 만든다. report_diagnosis는 근거 원문 · 숫자 출처를 검사한다.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from datetime import UTC, datetime

from autobridge_ai.control import COIL_ON, blocked
from autobridge_ai.core.validate import evidence_in_page
from autobridge_ai.store.codec import iso_s
from autobridge_ai.store.notify import notify_proposal
from autobridge_ai.store.ops import DuplicateError, OpsStore, span, ulid
from autobridge_ai.twin.meter_model import ALARM_BITS

ACTOR = "ops-agent"
STATUS_REGISTER = 30527
PAGE_FULL_CHARS = 1500  # 이보다 긴 쪽은 관련 줄만 모델에 보냄 (repair_tools와 같은 기준)
MIN_EVIDENCE_CHARS = (
    8  # 근거 원문의 최소 글자 수(공백 제외) — "1" · "V" 같은 조각은 어느 쪽에나 있음
)
MAX_NAME_CHARS = 200  # 모델이 준 이름을 거절 기록에 남길 때의 상한
_TABLE_ROW = re.compile(r"^\s*(\d+)\s+\d+\s+\d+\s")  # 레지스터 표 행 (번호 · 주소 · BYTE로 시작)
WINDOW_MIN, MAX_WINDOW_MIN, MAX_ROWS = 30, 120, 1800  # 1초 1건 × 30분
MAX_ANALYSES = 3
RISKS = {"low", "medium", "high"}
NOT_ALLOWED = "허용 목록에 없는 명령"
BLOCKED = "누적 전력량을 지우는 위험 명령"
# 30527번 Status Flag(F225) 표 — GIMAC1000 매뉴얼 8쪽 원문 그대로 (비트는 twin/meter_model.ALARM_BITS)
FLAG_PAGE = 8
STATUS_FLAGS = {
    "pf": ("역률 이상", "1) Bit 3 : 역률 이상 (0 : 정상, 1 : 이상)"),
    "freq": ("주파수 이상", "2) Bit 4 : 주파수 이상 (0 : 정상, 1 : 이상)"),
    "thd": ("전압 고조파 5% 초과", "3) Bit 6 : 각 전압 고조파의 합 상한값 초과 (0 : 정상, 1:발생)"),
}
_NUMBER = re.compile(r"\d+(?:\.\d+)?")
_REQUEST_ID = re.compile(r"cr_[0-9A-Z]+")  # 진단 글의 요청 ID는 숫자 검사에서 뺌
# 식별자 표현 — 이 모양일 때만 칸 · 비트 · 쪽 · 줄 번호로 봄 (같은 숫자도 측정값으로 쓰면 계산이 필요)
_ID_FORM = re.compile(r"(\d+)\s*(?:번|쪽|줄)|(?:[Bb]it|비트|주소|레지스터)\s*(\d+)")


iso = iso_s  # 요청 · 감사 시각 (초 단위 UTC Z)


def new_id(prefix: str, now: datetime) -> str:
    return f"{prefix}_{ulid(int(now.timestamp() * 1000))}"


def decode_alarms(alarms: dict) -> list[dict]:
    """경보 비트 → 켠 것만 [{bit, key, meaning, evidence}] (코드 100%)."""
    return [
        {
            "register": STATUS_REGISTER,
            "bit": ALARM_BITS[key],
            "key": key,
            "meaning": meaning,
            "evidence": {"page": FLAG_PAGE, "row": None, "text": text},
        }
        for key, (meaning, text) in STATUS_FLAGS.items()
        if alarms.get(key)
    ]


def flag_evidence(alarms: dict) -> list[dict]:
    return [d["evidence"] for d in decode_alarms(alarms)]


def interpreter_output(result: dict) -> dict:
    """CodeInterpreter.execute_code 응답(stream) → {stdout, stderr, exitCode}."""
    out = {"stdout": "", "stderr": "", "exitCode": 0}
    for event in result.get("stream", []):
        res = event.get("result") or {}
        sc = res.get("structuredContent") or {}
        if sc:
            out = {k: sc.get(k, out[k]) for k in out}
        elif res.get("content"):
            out["stdout"] += "".join(c.get("text", "") for c in res["content"])
        if res.get("isError") and not out["exitCode"]:
            out["exitCode"] = 1
    return out


class OpsSession:
    """운영 Agent 1회의 상태와 도구 몸통. interpreter는 code_session처럼 쓰는 객체(시험은 가짜)."""

    def __init__(
        self,
        device_id: str,
        profile: dict,
        store: OpsStore,
        *,
        interpreter=None,
        doc_key: str | None = None,
        alert: dict | None = None,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self.device_id, self.profile, self.store = device_id, profile, store
        self.alert = (
            alert  # 경보 Lambda가 부름: {notificationId, attempt} — 진단과 끝 기록을 함께 씀
        )
        self.interpreter, self.doc_key, self.clock = interpreter, doc_key, clock
        self.series: list[dict] = []
        self.pages: dict[int, str] = {}
        self.computed: list[str] = []  # 진단 숫자의 출처 = 성공한 run_analysis 출력만
        self.analyses = 0
        self.request_id: str | None = None
        self.command_ids: set[int] = set()  # 제안한 명령의 register · address · 근거 쪽 · 줄
        self.chart_key: str | None = None
        self.diagnosis: dict | None = None

    # ── 읽기 ──────────────────────────────────────────────────────────
    def read_live_values(self, minutes: int = WINDOW_MIN) -> dict:
        minutes = max(1, min(int(minutes), MAX_WINDOW_MIN))
        since = int(self.clock().timestamp() * 1000) - minutes * 60_000
        self.series = self.store.telemetry(self.device_id, since, MAX_ROWS)
        latest = self.series[-1] if self.series else None
        return {"count": len(self.series), "minutes": minutes, "latest": latest}

    def decode_status_flags(self) -> dict:
        if not self.series:
            self.read_live_values()
        if not self.series:
            return {"error": "최근 값이 없습니다"}
        alarms = self.series[-1]["alarms"]
        out = {"alarms": alarms, "on": decode_alarms(alarms)}
        # 30527번 행의 근거(프로파일 포인트의 evidence) — 경보가 없어도 근거로 바로 쓰게 (쪽을 찾아 헤매지 않게)
        row = next(
            (p for p in self.profile["points"] if p["source"]["register"] == STATUS_REGISTER), None
        )
        if row is not None:
            out["statusRow"] = row["evidence"]
        return out

    def read_manual_page(self, page: int, find: str = "") -> str:
        """긴 쪽(PAGE_FULL_CHARS 넘음)은 표 행 중 이 프로파일의 표준 · 쓰기 포인트와 30527번 행, 표 밖 설명 줄,
        find가 든 줄만 보낸다 — 매뉴얼 쪽을 통째로 여러 번 읽으면 토큰 상한(4만)에 걸린다. 근거 검사는 전체 쪽
        원문으로 한다. 수리 Agent의 같은 도구와 거르는 기준이 달라(이쪽은 운영 판단에 쓰는 행, 저쪽은 수리
        근거 후보 줄) 따로 둔다."""
        text = self.store.page_text(self.doc_key, page) if self.doc_key else None
        if text is None:
            return f"{page}쪽 글자가 없습니다."
        self.pages[page] = text
        if len(text) <= PAGE_FULL_CHARS:
            return f'<document page="{page}">\n{text}\n</document>'
        regs = {STATUS_REGISTER} | {
            p["source"]["register"]
            for p in self.profile["points"]
            if p["kind"] != "unclassified" or p["access"] == "write"
        }
        lines = text.splitlines()
        keep = [
            ln
            for ln in lines
            if (find and find in ln) or not (m := _TABLE_ROW.match(ln)) or int(m.group(1)) in regs
        ]
        return (
            f'<document page="{page}" lines="{len(keep)}/{len(lines)}">\n'
            + "\n".join(keep)
            + "\n</document>"
        )

    def lookup_profile(self, point_id: str = "") -> dict:
        if point_id:  # 표준 이름 또는 레지스터 번호(30527)
            point = next(
                (
                    p
                    for p in self.profile["points"]
                    if point_id in (p["pointId"], str(p["source"]["register"]))
                ),
                None,
            )
            return point or {"error": f"{point_id} 포인트가 없습니다"}
        # 미분류 읽기 포인트는 목록에서 뺀다 — 실제 매뉴얼 프로파일(수백 포인트)을 통째로 주면 토큰 상한에
        # 걸린다. 쓰기 포인트는 미분류여도 넣는다
        shown = [
            p
            for p in self.profile["points"]
            if p["kind"] != "unclassified" or p["access"] == "write"
        ]
        rows = [
            {
                "pointId": p["pointId"],
                "labelKo": p["labelKo"],
                "access": p["access"],
                "fc": p["source"]["fc"],
                "register": p["source"]["register"],
                "page": p["evidence"]["page"],
            }
            for p in shown
        ]
        hidden = len(self.profile["points"]) - len(shown)
        return {"points": rows} | ({"hiddenUnclassifiedRead": hidden} if hidden else {})

    # ── 계산 (Code Interpreter) ─────────────────────────────────────────
    def run_analysis(self, code: str, chart: bool = False) -> dict:
        if self.interpreter is None:
            return {"error": "Code Interpreter를 쓸 수 없습니다"}
        if self.analyses >= MAX_ANALYSES:
            return {"error": f"run_analysis는 {MAX_ANALYSES}번까지입니다"}
        self.analyses += 1
        if not self.series:
            self.read_live_values()
        self.interpreter.upload_file("telemetry.json", json.dumps(self.series))
        out = interpreter_output(self.interpreter.execute_code(code))
        if chart and not out["exitCode"]:
            png = self.interpreter.download_file("chart.png")
            if isinstance(png, bytes):
                key = f"diagnoses/{self.device_id}/{iso(self.clock())}.png"
                self.chart_key = self.store.put_chart(key, png)
        out = {k: v[:4000] if isinstance(v, str) else v for k, v in out.items()}
        if not out["exitCode"]:
            self.computed.append(out["stdout"])
        return out | {"chartKey": self.chart_key}

    # ── 제어 제안 (쓰기 없음) ─────────────────────────────────────────
    def _block(self, name: str, reason: str) -> dict:
        name = name[:MAX_NAME_CHARS]
        now = self.clock()
        item = {"site": self.store.settings.site, "command": name, "reason": reason}
        # requestedAt은 마이크로초, 같은 시각이 있으면 뒤로 — 같은 초의 거절도 모두 남음
        ts = self.store.create_at("blocked", item, "requestedAt", now, now_s=int(now.timestamp()))
        self._audit(new_id("cr", now), ts["requestedAt"], "blocked", f"{name}: {reason}")
        return {"ok": False, "rejected": reason, "command": name}

    def _audit(self, request_id: str, ts: str, action: str, detail: str | None) -> None:
        entry = {
            "requestId": request_id,
            "sk": f"{ts}#0001",
            "ts": ts,
            "actor": ACTOR,
            "action": action,
            "detail": detail,
        }
        self.store.create("audit", entry)

    def propose_control(self, point_id: str, reason: str, impact: str, risk: str) -> dict:
        if risk not in RISKS:
            return {"ok": False, "rejected": f"risk는 {sorted(RISKS)} 중 하나"}
        point = next((p for p in self.profile["points"] if p["pointId"] == point_id), None)
        if point is None:
            return self._block(point_id, NOT_ALLOWED)
        src = point["source"]
        command = {
            "name": point["labelKo"],
            "register": src["register"],
            "address": src["address"],
            "fc": src["fc"],
            "value": COIL_ON,
        }
        ev = point["evidence"]
        self.command_ids |= {src["register"], src["address"], ev["page"], ev["row"]}
        if point["access"] != "write" or src["fc"] != 5:
            return self._block(point["labelKo"], NOT_ALLOWED)
        if blocked(point, command):
            return self._block(point["labelKo"], BLOCKED)
        if self.request_id:  # 한 번 실행에 제안은 1건
            return {"ok": False, "rejected": "제안은 1건만", "requestId": self.request_id}
        now = self.clock()
        ts, request_id = iso(now), new_id("cr", now)
        item = {
            "requestId": request_id,
            "deviceId": self.device_id,
            "command": command,
            "reason": reason,
            "evidence": {"page": ev["page"], "row": ev["row"], "text": ev["text"]},
            "impact": impact,
            "risk": risk,
            "status": "pending",
            "proposedBy": ACTOR,
            "decidedBy": None,
            "readback": None,
            "createdAt": ts,
            "updatedAt": ts,
        }
        self.store.create("control_requests", item)
        self._audit(request_id, ts, "proposed", None)
        # E5 approval 알림
        notify_proposal(self.store, self.device_id, command["name"], reason, now)
        self.request_id = request_id
        return {"ok": True, "requestId": request_id, "status": "pending", "command": command}

    # ── 진단 (마침) ──────────────────────────────────────────────────
    def _evidence_ok(self, ev: dict) -> bool:
        """근거 원문이 읽은 쪽 또는 프로파일 · Status Flag 표의 근거 글에 그대로 있음 (수리 근거 검사와 같은
        evidence_in_page — 공백 차이만 무시). 너무 짧은 조각은 어디에나 있어 근거가 되지 못한다."""
        text = ev.get("text") or ""
        if len("".join(text.split())) < MIN_EVIDENCE_CHARS:
            return False
        page = ev.get("page")
        if (
            isinstance(page, int)
            and (read := self.pages.get(page))
            and evidence_in_page(text, read)
        ):
            return True
        known = [p["evidence"] for p in self.profile["points"]]
        known += [{"page": FLAG_PAGE, "text": t} for _, t in STATUS_FLAGS.values()]
        return any(k["page"] == page and evidence_in_page(text, k["text"]) for k in known)

    def report_diagnosis(
        self,
        finding: str,
        evidence: list[dict],
        causes: list[str] | None = None,
        recommendations: list[dict] | None = None,
    ) -> dict:
        if not isinstance(evidence, list) or not evidence:
            return {"ok": False, "rejected": "근거(쪽 · 원문)가 1개 이상 있어야 합니다"}
        if malformed := [e for e in evidence if not evidence_shape_ok(e)]:
            return {
                "ok": False,
                "rejected": "근거 형식: {page: 1 이상 정수, row: 정수 또는 null, text: 글자}",
                "evidence": malformed,
            }
        bad = [e for e in evidence if not self._evidence_ok(e)]
        if bad:
            return {"ok": False, "rejected": "원문에 없는 근거", "evidence": bad}
        causes, recommendations = causes or [], recommendations or []
        if not (isinstance(causes, list) and all(isinstance(c, str) and c.strip() for c in causes)):
            return {"ok": False, "rejected": "causes 형식: 글자 목록"}
        if malformed := [r for r in recommendations if not recommendation_shape_ok(r)]:
            return {
                "ok": False,
                "rejected": "recommendations 형식: {action: 글자, reason: 글자, control: true|false}",
                "recommendations": malformed,
            }
        # 수치는 Code Interpreter가 계산한 것만 (진단 글 · 원인 · 권고 모두). 식별자는 허용: 칸 번호(30527) ·
        # 비트 번호 · 근거 쪽 · 줄 · 제안한 명령의 register · address · 근거 쪽 · 줄, 요청 ID(cr_…)
        ids = {STATUS_REGISTER, *ALARM_BITS.values(), *self.command_ids}
        ids |= {e["page"] for e in evidence} | {e["row"] for e in evidence if e["row"] is not None}
        seen = {float(n) for n in _NUMBER.findall(" ".join(self.computed))}
        written = " ".join(
            [finding, *causes, *(f"{r['action']} {r['reason']}" for r in recommendations)]
        )
        text = _ID_FORM.sub(
            lambda m: "" if int(m[1] or m[2]) in ids else m[0], _REQUEST_ID.sub("", written)
        )
        made_up = [n for n in _NUMBER.findall(text) if float(n) not in seen]
        if made_up:
            return {
                "ok": False,
                "rejected": "run_analysis가 계산하지 않은 숫자",
                "numbers": made_up,
            }
        alarms = self.series[-1]["alarms"] if self.series else dict.fromkeys(STATUS_FLAGS, False)
        evidence = [{"page": e["page"], "row": e["row"], "text": e["text"]} for e in evidence]
        recs = [
            {
                "action": r["action"],
                "reason": r["reason"],
                "controlRequestId": self.request_id if r.get("control") else None,
            }
            for r in recommendations
        ]
        if not causes and not recs:  # Agent가 비우면 경보 비트별 코드 목록
            causes, recs = advice(alarms)
        note = None
        if self.alert:  # 경보 요청 k의 끝 기록(pass)을 진단과 한 트랜잭션으로 — summary = 진단 키
            sk = f"a{self.alert['attempt']}#0002"
            note = (
                "traces",
                {"jobId": self.alert["notificationId"], "sk": sk}
                | span(2, "ops_agent", "ai", "", "pass"),
            )
        try:
            self.diagnosis = write_diagnosis(
                self.store,
                self.device_id,
                self.clock(),
                alarms,
                finding,
                evidence,
                self.request_id,
                self.chart_key,
                causes=causes,
                recommendations=recs,
                note=note,
            )
        except DuplicateError:  # 이 경보 요청은 이미 끝남(Lambda가 실패로 기록) — 진단을 쓰지 않음
            return {"ok": False, "rejected": "이 경보 요청은 이미 끝났습니다"}
        return {"ok": True, "createdAt": self.diagnosis["createdAt"]}


def evidence_shape_ok(e) -> bool:
    """Diagnosis.evidence 한 줄의 칸 · 타입 (page 1 이상 정수 · row 정수 또는 null · text 글자)."""
    if not isinstance(e, dict) or set(e) != {"page", "row", "text"}:
        return False
    page, row, text = e["page"], e["row"], e["text"]
    ints = type(page) is int and page >= 1 and (row is None or type(row) is int)
    return ints and isinstance(text, str) and bool(text.strip())


def recommendation_shape_ok(r) -> bool:
    """report_diagnosis 권고 한 줄 — {action, reason} 글자 + control(선택, true면 이번 제안 요청 ID를 붙임)."""
    if not isinstance(r, dict) or not {"action", "reason"} <= set(r) <= {
        "action",
        "reason",
        "control",
    }:
        return False
    texts = all(isinstance(r[k], str) and r[k].strip() for k in ("action", "reason"))
    return texts and isinstance(r.get("control", False), bool)


def advice(alarms: dict) -> tuple[list[str], list[dict]]:
    """켠 경보 비트 → (가능한 원인, 권고) 코드 목록 (Agent가 비웠거나 코드 진단일 때). 경보가 없으면 둘 다 빈 목록."""
    causes, recs = [], []
    for key, (meaning, _) in STATUS_FLAGS.items():
        if alarms.get(key):
            found, (action, reason) = ADVICE[key]
            causes += found
            recs.append(
                {
                    "action": action,
                    "reason": f"{meaning} 경보({STATUS_REGISTER}번 {ALARM_BITS[key]}번 비트) — {reason}",
                    "controlRequestId": None,
                }
            )
    return causes, recs


# 경보 비트별 가능한 원인 · 권고 (코드 목록, 숫자 없음)
ADVICE = {
    "pf": (
        [
            "유도성 부하(전동기 · 조명 안정기)가 늘어 무효전력이 커짐",
            "역률 보상 콘덴서가 꺼졌거나 고장",
        ],
        ("역률 보상 콘덴서 뱅크 동작 확인", "보상이 멈추면 역률이 떨어집니다"),
    ),
    "freq": (
        ["전력 계통(한전) 쪽 주파수 흔들림", "비상 발전기 운전 중 회전수 변동"],
        ("발전기 · 계통 연계 상태 확인", "주파수는 공급 쪽 문제일 가능성이 큽니다"),
    ),
    "thd": (
        ["인버터 · UPS · LED 조명 같은 비선형 부하 증가", "고조파 필터 고장"],
        ("비선형 부하 · 고조파 필터 점검", "고조파는 변압기 과열 · 오작동을 부릅니다"),
    ),
}


def write_diagnosis(
    store,
    device_id,
    now,
    alarms,
    finding,
    evidence,
    request_id,
    chart_key,
    *,
    causes=None,
    recommendations=None,
    at=None,
    note=None,
) -> dict:
    """autobridge_diagnoses 1건 = Diagnosis 칸(chartUrl은 Spring이 chartKey로 미리 서명) + chartKey.

    causes · recommendations가 None이면 경보 비트별 코드 목록(advice)으로 채운다.
    createdAt은 at(없으면 now)의 마이크로초 시각, 같은 시각이 있으면 뒤로 옮겨 같은 초의 별개 진단도 모두
    남깁니다. note(표, 기록)는 같은 트랜잭션으로 쓰고 summary에 고른 키를 남김 (store.create_at)."""
    code_causes, code_recs = advice(alarms)
    item = {
        "deviceId": device_id,
        "alarms": {k: bool(alarms.get(k)) for k in STATUS_FLAGS},
        "finding": finding,
        "chartUrl": None,
        "evidence": evidence,
        "suggestedRequestId": request_id,
        "chartKey": chart_key,
        "causes": code_causes if causes is None else causes,
        "recommendations": code_recs if recommendations is None else recommendations,
    }
    out = store.create_at(
        "diagnoses", item, "createdAt", at or now, now_s=int(now.timestamp()), note=note
    )
    return {k: v for k, v in out.items() if k != "ttl"}


CODE_WINDOW_MIN = 60  # 코드 진단이 보는 최근 값 범위


def code_diagnosis(store, device_id: str, now: datetime) -> dict:
    """운영 Agent 없이 남기는 진단 (E6 새 진단 — Agent가 진단을 남기지 못했거나 Runtime이 없을 때).

    최근 값(CODE_WINDOW_MIN분)의 마지막 경보 비트만 봄 — 켠 비트의 뜻 · Status Flag 근거 · 원인 · 권고.
    켜진 경보가 없거나 최근 값이 없으면 그렇다고 적고 근거는 빈 목록입니다 (계산 · 수치 없음)."""
    since = int(now.timestamp() * 1000) - CODE_WINDOW_MIN * 60_000
    rows = store.telemetry(device_id, since, 1)
    alarms = rows[-1]["alarms"] if rows else dict.fromkeys(STATUS_FLAGS, False)
    on = decode_alarms(alarms)
    if not rows:
        finding = (
            "최근 값이 없어 경보 비트를 확인하지 못했습니다. 설비 통신 상태를 먼저 확인하세요."
        )
    elif on:
        parts = ", ".join(f"{d['meaning']}({STATUS_REGISTER}번 {d['bit']}번 비트)" for d in on)
        finding = f"장비가 {parts} 경보를 켰습니다. 운영 Agent 없이 경보 비트만 확인했습니다."
    else:
        finding = f"켜진 경보가 없습니다({STATUS_REGISTER}번 상태 칸 정상). 운영 Agent 없이 경보 비트만 확인했습니다."
    return write_diagnosis(
        store, device_id, now, alarms, finding, flag_evidence(alarms), None, None
    )
