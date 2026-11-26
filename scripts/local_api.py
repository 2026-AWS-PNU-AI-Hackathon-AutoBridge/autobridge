"""로컬 스크립트 공용 — backend API 호출 · 시험 매뉴얼 목록(manifest) · 연동 한 번(A1 → A2 → A4 → 검토 → B3).

표준 라이브러리만 쓴다. local_e2e.py(끝까지 시험) · local_demo.py(데모 설비를 실제 매뉴얼로 연결)가 함께 쓴다.

시험 매뉴얼은 레포에 넣지 않는다(제조사 문서라 재배포 허용이 없음). 대신 목록 파일(manifest.json)이나 폴더를
가리킨다 — `AUTOBRIDGE_SAMPLE_MANUALS`:
  - manifest.json 경로: [{id, vendor, model, format, path, sourceUrl, …}] (path가 상대 경로면 목록 파일 기준)
  - 폴더 경로: 그 안의 pdf · xlsx · csv 전부 (id = 파일 이름, vendor · model은 모름)
없으면 `AUTOBRIDGE_GIMAC_PDF` 하나, 그것도 없으면 빈 목록이고 설정 방법을 안내한다.
"""

from __future__ import annotations

import http.cookiejar
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

BASE = "http://localhost:8080/api"
TYPES = {".pdf": "application/pdf", ".csv": "text/csv",
         ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}  # fmt: skip
FINAL = {"review", "done", "failed", "needs_human", "approved"}
NO_MANUALS = (
    "시험 매뉴얼이 설정되지 않았다 — AUTOBRIDGE_SAMPLE_MANUALS(manifest.json 또는 폴더 경로)나 "
    "AUTOBRIDGE_GIMAC_PDF(GIMAC1000 PDF 하나)를 넣는다."
)
# 가상 미터가 Modbus 43번으로 알리는 장비 (ai/src/autobridge_ai/twin/meter_model.py IDENTITY)
VIRTUAL_METER = ("LS ELECTRIC", "GIMAC1000")


class Api:
    def __init__(self, base: str = BASE) -> None:
        self.base, self.jar = base, http.cookiejar.CookieJar()
        self.http = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def call(self, method: str, path: str, body=None, timeout: float = 90) -> tuple[int, object]:
        xsrf = next((c.value for c in self.jar if c.name == "XSRF-TOKEN"), "")
        headers = {"Content-Type": "application/json", "X-XSRF-TOKEN": xsrf}
        if method != "GET":
            headers["Idempotency-Key"] = str(uuid.uuid4())
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=headers)
        try:
            with self.http.open(req, timeout=timeout) as resp:
                raw = resp.read()
                return resp.status, json.loads(raw) if raw else None
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            try:
                return exc.code, json.loads(raw)
            except ValueError:
                return exc.code, raw.decode(errors="replace")

    def get(self, path: str):
        return self.call("GET", path)

    def post(self, path: str, body=None, timeout: float = 90):
        return self.call("POST", path, {} if body is None else body, timeout)

    def login(self, role: str = "admin") -> tuple[int, object]:
        """개발용 로그인 (backend local 프로필) — G1으로 XSRF-TOKEN 쿠키를 받고 dev-login."""
        self.get("/v1/me")
        return self.post("/v1/auth/dev-login", {"role": role})


def problem(body) -> str:
    if isinstance(body, dict) and "code" in body:
        return f"{body.get('code')} {body.get('detail') or body.get('title')}"
    return str(body)[:200]


def wait(fn, done, limit_s: float, every: float = 3.0):
    """fn()을 done(값)이 참이 될 때까지 (limit_s까지) — 마지막 값."""
    end, value = time.monotonic() + limit_s, None
    while time.monotonic() < end:
        value = fn()
        if done(value):
            return value
        time.sleep(every)
    return value


def _norm(text: str | None) -> str:
    return "".join((text or "").split()).casefold()


def load_manuals(source: str | os.PathLike | None = None) -> list[dict]:
    """시험 매뉴얼 목록 — 파일이 실제로 있는 것만. 각 항목은 {id, vendor, model, format, path(절대), …}."""
    spec = source or os.environ.get("AUTOBRIDGE_SAMPLE_MANUALS")
    path = Path(spec).expanduser() if spec else None
    items: list[dict] = []
    if path is not None and path.is_dir():
        items = [{"id": f.name, "vendor": None, "model": None, "format": f.suffix.lstrip("."), "path": str(f)}
                 for f in sorted(path.rglob("*")) if f.suffix.lower() in TYPES]  # fmt: skip
    elif path is not None and path.is_file():
        for item in json.loads(path.read_text(encoding="utf-8")):
            doc = Path(item["path"]).expanduser()
            items.append(item | {"path": str(doc if doc.is_absolute() else path.parent / doc)})
    elif gimac := os.environ.get("AUTOBRIDGE_GIMAC_PDF"):
        items = [{"id": "gimac1000", "vendor": "LS ELECTRIC", "model": "GIMAC1000", "format": "pdf", "path": gimac}]  # fmt: skip
    elif path is None:
        print(NO_MANUALS, file=sys.stderr)
    return [
        i for i in items if Path(i["path"]).is_file() and Path(i["path"]).suffix.lower() in TYPES
    ]


def manual_for(vendor: str, model: str, manuals: list[dict]) -> dict | None:
    """제조사 · 모델이 같은 매뉴얼 (띄어쓰기 · 대소문자 무시). 데모 설비 = 가상 미터(GIMAC1000)의 매뉴얼."""
    return next((m for m in manuals if (_norm(m.get("vendor")), _norm(m.get("model"))) == (_norm(vendor), _norm(model))), None)  # fmt: skip


def upload(api: Api, doc: Path) -> str:
    """A1 업로드 주소 → 미리 서명 PUT. docKey."""
    data = doc.read_bytes()
    s, ticket = api.post("/v1/uploads", {"fileName": doc.name, "contentType": TYPES[doc.suffix.lower()], "size": len(data)})  # fmt: skip
    if s != 200:
        raise RuntimeError(f"A1 업로드 주소 {s} {problem(ticket)}")
    put = urllib.request.Request(ticket["uploadUrl"], data=data, method=ticket["method"], headers=ticket["headers"])  # fmt: skip
    with urllib.request.urlopen(put, timeout=120) as resp:
        if resp.status != 200:
            raise RuntimeError(f"A1 PUT {resp.status}")
    return ticket["docKey"]


def integrate(api: Api, doc: Path, device: dict, connection: dict, *, request: str,
              approve: bool = True, note: str = "로컬 연동 — 확인 필요 항목을 모두 확인 처리",
              limit_s: float = 45 * 60, log=print) -> dict:  # fmt: skip
    """매뉴얼 하나로 실제 연동: A1 → A2 해석 → A4 → 파이프라인(실제 Bedrock) → 검토(확인 필요 모두 ok) → B3 승인.

    돌려주는 값: {jobId, status, error, elapsedS, tokens, points, mapped, review, vendor, model, deviceId, profileId,
    profileVersion, interpret}. 실패해도 예외 대신 status · error로 (승인하지 않음)."""
    started = time.monotonic()
    out: dict = {"doc": doc.name}
    doc_key = upload(api, doc)
    s, it = api.post("/v1/requests/interpret", {"docKey": doc_key, "request": request}, timeout=300)
    ok = s == 200
    out["interpret"] = f"{it.get('docType')} · {it.get('pages')}쪽 · 요청 {[p['pointId'] for p in it.get('wanted') or []]}" if ok else f"{s} {problem(it)}"  # fmt: skip
    wanted = [p["pointId"] for p in it.get("wanted") or []] if ok else []
    wanted = wanted or ["volt_avg", "curr_avg", "power_active_total", "energy_active_import"]
    answers = [{"questionId": q["questionId"], "value": q["options"][0]["value"]}
               for q in (it.get("questions") or []) if ok and q.get("options")]  # fmt: skip
    body = {"docKey": doc_key, "request": request, "wanted": wanted, "targetBms": "c",
            "device": {"deviceId": None, "vendor": None, "model": None} | device,
            "connection": connection, "answers": answers, "mode": "fresh", "source": "web"}  # fmt: skip
    s, job = api.post("/v1/jobs", body)
    if s != 202:
        return out | {"status": f"A4 {s}", "error": problem(job)}
    jid = out["jobId"] = job["jobId"]
    seen: list[str] = []

    def poll():
        _, j = api.get(f"/v1/jobs/{jid}")
        step = f"{j.get('status')}/{j.get('step')}/{j.get('progress')}"
        if step not in seen:
            seen.append(step)
            log(f"   … {step}")
        return j

    j = wait(poll, lambda j: j.get("status") in FINAL, limit_s, 5)
    out |= {"status": j.get("status"), "error": j.get("error"), "elapsedS": j.get("elapsedS"),
            "tokens": j.get("tokens"), "logs": len(j.get("logs") or [])}  # fmt: skip
    if j.get("status") != "review":
        return out
    _, j = api.get(f"/v1/jobs/{jid}?include=points")
    points = j.get("points") or []
    out |= {"points": len(points), "mapped": sum(p.get("kind") != "unclassified" for p in points),
            "review": sum(p.get("confidence") == "review" for p in points),
            "pointIds": sorted(p["pointId"] for p in points if p.get("kind") != "unclassified")}  # fmt: skip
    if not approve:
        return out
    bad = []
    for p in points:
        if p.get("confidence") == "review" and p.get("reviewStatus") == "pending":
            s, r = api.post(f"/v1/jobs/{jid}/review", {"pointId": p["pointId"], "decision": "ok", "changes": None, "note": note})  # fmt: skip
            if s != 200:
                bad.append(f"{p['pointId']} {problem(r)}")
    if bad:
        return out | {"status": "review", "error": f"검토 실패 {bad[:3]}"}
    s, ap = api.post(f"/v1/jobs/{jid}/approve", timeout=180)
    if s != 200:
        return out | {"status": "review", "error": f"B3 {s} {problem(ap)}"}
    _, done = api.get(f"/v1/jobs/{jid}")
    out |= {"status": done.get("status"), "deviceId": ap["deviceId"], "profileId": ap["profileId"],
            "profileVersion": ap["profileVersion"], "wallS": round(time.monotonic() - started)}  # fmt: skip
    s, reg = api.get(f"/v1/registry/{ap['profileId']}")
    if s == 200:
        out |= {"vendor": reg.get("vendor"), "model": reg.get("model")}
    return out
