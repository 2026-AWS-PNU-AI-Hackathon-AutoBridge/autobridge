#!/usr/bin/env python3
# /// script
# requires-python = ">=3.13"
# dependencies = ["openpyxl>=3.1,<4"]
# ///
"""로컬 API 끝까지 시험 — scripts/dev.sh로 띄운 backend(:8080)에 화면 없이 A1 → … → F4를 차례로 부른다.

    python3 scripts/local_e2e.py                       # 시험 문서: 시험 매뉴얼 목록의 GIMAC1000 (없으면 fixture xlsx)
    python3 scripts/local_e2e.py --doc 매뉴얼.pdf       # 실제 PDF · xlsx
    python3 scripts/local_e2e.py --doc xlsx            # ai/tests/fixtures로 만든 작은 xlsx
    python3 scripts/local_e2e.py --only C,D,F          # 묶음만 (A · B · C · E · D · F)
    python3 scripts/local_e2e.py --meter-host virtual-meter   # compose --profile app (게이트웨이가 컨테이너)
    python3 scripts/local_e2e.py --manifest <manifest.json> --id a,b   # 목록의 매뉴얼마다 A4 → 검토 → B3만, 결과 표
    python3 scripts/local_e2e.py --manifest <manifest.json> --list     # 목록 보기

Bedrock을 쓰는 단계(A2 해석 · 파이프라인 읽기 · 표준화 · E1 대화 · C5 수리 · E2/E3 운영 Agent)는 이 컴퓨터의
AWS 자격 증명이 있어야 통과한다. 결과는 단계마다 통과/실패 한 줄과 마지막 표. 표준 라이브러리만 쓴다
(xlsx를 만들 때만 openpyxl — 파일 머리의 PEP 723 의존성으로 `uv run scripts/local_e2e.py`가 준비한다).
시험 매뉴얼 목록은 AUTOBRIDGE_SAMPLE_MANUALS (scripts/local_api.py load_manuals).
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from local_api import (
    BASE,
    FINAL,
    VIRTUAL_METER,
    Api,
    integrate,
    load_manuals,
    manual_for,
    problem,
    upload,
    wait,
)

ROOT = Path(__file__).resolve().parents[1]
CONN = {"transport": "modbus_tcp", "host": "127.0.0.1", "port": 5020, "slaveId": 1,
        "baud": None, "parity": None, "deviceInstance": None, "pollMs": 2000}  # fmt: skip
E2E = "E2E"  # 이 시험이 만든 설비 이름 앞말 (scripts/local_cleanup.py가 이 이름으로 지움)
GUIDED = "UnreadableDocumentError"  # 레지스터 표가 없는 문서의 작업 오류 코드 (ai core/inspect) — 안내로 끝남


RESULTS: list[tuple[str, str, str]] = []


def record(step: str, ok: bool, note: str) -> bool:
    RESULTS.append((step, "통과" if ok else "실패", note))
    print(f"{'✔' if ok else '✖'} {step:4} {note}", flush=True)
    return ok


def make_xlsx() -> Path:
    """ai/tests/fixtures/profile_gimac1000.json의 포인트로 만든 Modbus 맵 xlsx (매뉴얼 표 모양 — 단위는 미터가 보내는
    원래 단위(W · Wh), 전력량 비고에 Giga 카운터 합산 · EX 전용을 적음. 프로파일의 화면 단위(kW)를 그대로 쓰면
    가상 미터 값과 1000배 어긋남)."""
    from openpyxl import Workbook

    profile = json.loads((ROOT / "ai/tests/fixtures/profile_gimac1000.json").read_text("utf-8"))
    wb = Workbook()
    ws = wb.active
    ws.title = "Modbus Map"
    ws.append(["LS ELECTRIC GIMAC1000 Modbus Map (시험용 — fixture에서 만듦)"])
    ws.append(
        [
            "REGISTER",
            "ADDRESS",
            "BYTE",
            "REGISTER NAME",
            "RANGE",
            "UNIT",
            "FORMAT",
            "속성",
            "SWAP",
            "비고",
        ]
    )
    for p in profile["points"]:
        s, expr = p["source"], p["transform"]["expr"]
        unit = p.get("unit") or ""
        if "0.001" in expr and unit.startswith("k"):
            unit = unit[1:]  # 화면 kW ← 매뉴얼 W
        notes = ["EX Model만 지원"] if p.get("requires") else []
        if "giga" in expr:
            counter = p["transform"]["inputs"]["giga"]["address"] + 30001
            notes.append(f"전력량 Read 시 Giga 카운터 값({counter})을 합산 필요")
        rng = " ~ ".join(f"{v:,.1f}" for v in p.get("range") or [])
        ws.append([s["register"], s["address"], s["count"] * 2, p["labelKo"], rng, unit, s["type"].upper(),
                   "W" if p["access"] == "write" else "R", "O" if s["count"] == 2 else "X", ", ".join(notes)])  # fmt: skip
    # fixture에 없는 실제 매뉴얼 줄 — 운영 Agent의 제어 제안(E3) · 다시 읽기(E4) · 경보 근거(30527) · 수리 Agent의
    # 두 칸 순서 근거(41009 · 41022 SWAP 설정, 각주)용 (매뉴얼 1 · 2 · 5 · 6쪽 원문 그대로)
    for row in ([30147, 146, 4, "MAX 디멘드 유효전력", "0 ~ 999.9M", "W", "FLOAT32", "R", "O", "EX Model만 지원 가능"],
                [30527, 526, 2, "Status Flag", "-", "-", "F225", "R", "X", ""],
                [1101, 1100, 2, "MAX DEMAND W RESET", "-", "-", "F001", "W", "-", ""],
                [41009, 1008, 2, "485 통신속도 및 SWAP 여부", "상위(SWAP):1~2/하위(속도):1~3", "-", "F218", "R",
                 "상위(SWAP):1(NO),하위(속도):3(38400bps)", ""],
                [41022, 1021, 2, "Ethernet Module Swap 여부", "0x0000 : On, 0x5555 : off", "-", "F038", "R", "0x0000", ""],
                ["*40000번지는 SWAP 적용치 않음"]):  # fmt: skip
        ws.append(row)
    path = Path(tempfile.mkdtemp()) / "gimac1000_map.xlsx"
    wb.save(path)
    return path


def section_a(api: Api, doc: Path, ctx: dict) -> None:
    try:
        ctx["docKey"] = upload(api, doc)
    except (RuntimeError, OSError) as exc:
        record("A1", False, f"업로드 {exc}")
        return
    record(
        "A1",
        True,
        f"업로드 주소 · 미리 서명 PUT ({doc.name}, {doc.stat().st_size} 바이트) → {ctx['docKey']}",
    )
    request = "전압, 전류, 순시 전력, 누적 전력량 연결해 줘"
    s, it = api.post("/v1/requests/interpret", {"docKey": ctx["docKey"], "request": request})
    ok = s == 200
    ids = (
        [p["pointId"] for p in it.get("wanted") or []] if ok else []
    )  # 계약 JobCreate.wanted는 ID 글자 목록
    record("A2", ok, f"해석 {s} " + (f"{it['docType']} · {it['pages']}쪽 · 요청 {ids}" if ok else problem(it)))  # fmt: skip
    if ok:
        qs, cands = it.get("questions") or [], it.get("candidatePoints") or []
        record("A2", bool(qs) and bool(cands) and all(q.get("options") for q in qs),
               f"되묻기 {[q['questionId'] for q in qs]} · 후보 {len(cands)}개(추천 {sum(bool(c.get('recommended')) for c in cands)}) · "
               f"통신 기본값 {(it.get('defaults') or {}).get('baud')}/{(it.get('defaults') or {}).get('parity')} "
               f"근거 {((it.get('defaults') or {}).get('evidence') or {}).get('page')}쪽")  # fmt: skip
    wanted = ids or ["volt_avg", "curr_avg", "power_active_total", "energy_active_import"]
    # 질문마다 첫 보기로 답함 (화면에서 사람이 고르는 자리)
    answers = [{"questionId": q["questionId"], "value": q["options"][0]["value"]}
               for q in (it.get("questions") or []) if ok and q.get("options")]  # fmt: skip
    body = {"docKey": ctx["docKey"], "request": request, "wanted": wanted, "targetBms": "c",
            # 제조사 · 모델은 비움 — 파이프라인이 매뉴얼에서 읽어(장치 식별 표 · AI) F3 장치 식별이 등록부에서 찾게
            "device": {"name": f"{E2E} 미터 {time.strftime('%H%M%S')}", "site": "main", "floor": "3F", "deviceId": None,
                       "vendor": None, "model": None},
            "connection": CONN, "answers": answers, "mode": "fresh", "source": "web"}  # fmt: skip
    s, job = api.post("/v1/jobs", body)
    if not record("A4", s == 202, f"작업 {s} {job.get('jobId') if s == 202 else problem(job)}"):
        return
    ctx["jobId"] = jid = job["jobId"]
    seen: list[str] = []

    def poll():
        _s, j = api.get(f"/v1/jobs/{jid}")
        step = f"{j.get('status')}/{j.get('step')}/{j.get('progress')}"
        if step not in seen:
            seen.append(step)
            print(f"   … {step}", flush=True)
        return j

    j = wait(poll, lambda j: j.get("status") in FINAL, 30 * 60, 5)
    ctx["job"] = j
    note = f"{j.get('status')} · 토큰 {j.get('tokens')} · 확인 필요 {j.get('reviewLeft')} · 걸린 {j.get('elapsedS')}초"
    if j.get("error"):
        note += f" · 오류 {j['error']}"
    record("A5", j.get("status") == "review", note)
    logs = j.get("logs") or []
    record(
        "A5",
        bool(logs),
        f"작업 기록 {len(logs)}줄" + (f" — 끝: {logs[-1]['message'][:80]}" if logs else ""),
    )
    s, tr = api.get(f"/v1/jobs/{jid}/trace")
    record(
        "A6",
        s == 200,
        f"추적 {s} · 수리 시도 {len(tr.get('attempts', [])) if s == 200 else problem(tr)}",
    )
    s, lst = api.get("/v1/jobs?limit=20")
    record("A7", s == 200 and any(i["jobId"] == jid for i in lst.get("items", [])), f"목록 {s}")


def section_b(api: Api, ctx: dict) -> None:
    jid = ctx.get("jobId")
    if not jid or (ctx.get("job") or {}).get("status") != "review":
        record("B", False, "검토할 작업이 없음 (A 단계가 review까지 가지 못함)")
        return
    s, j = api.get(f"/v1/jobs/{jid}?include=points")
    points = j.get("points") or []
    first = next((p for p in points if p.get("evidence")), None)
    if first:
        s, ev = api.get(f"/v1/jobs/{jid}/points/{first['pointId']}/evidence")
        img = ev.get("pageImageUrl") if s == 200 else None
        got = 0
        if img:
            with urllib.request.urlopen(img, timeout=30) as resp:
                got = len(resp.read())
        where = (f"시트 {ev.get('sheet')} · {ev.get('row')}행 (쪽 그림 없음)" if ev.get("sheet") else f"{ev.get('page')}쪽 · 쪽 그림 {got} 바이트") if s == 200 else problem(ev)  # fmt: skip
        # PDF는 쪽 그림이 있어야, Excel은 그림 대신 시트 위치가 있어야 (계약 v1.7.1)
        record(
            "B1",
            s == 200 and bool(got or ev.get("sheet")),
            f"근거 {first['pointId']} {s} · {where}",
        )
    pending = [p for p in points if p.get("confidence") == "review" and p.get("reviewStatus") == "pending"]  # fmt: skip
    left, bad = j.get("reviewLeft"), []
    for i, p in enumerate(pending):
        body = {"pointId": p["pointId"], "decision": "ok", "changes": None, "note": None}
        if (
            i == 0 and p.get("unit") is not None
        ):  # 하나는 사람 수정(edit)으로 — 등록부 reason=human_edit
            body = {"pointId": p["pointId"], "decision": "edit", "changes": {"unit": p["unit"]}, "note": "로컬 시험 확인"}  # fmt: skip
        s, r = api.post(f"/v1/jobs/{jid}/review", body)
        if s != 200:
            bad.append(f"{p['pointId']} {problem(r)}")
        else:
            left = r["reviewLeft"]
    record(
        "B2",
        not bad,
        f"확인 {len(pending)}개 → 남은 {left}" + (f" · 실패 {bad[:2]}" if bad else ""),
    )
    s, ap = api.post(f"/v1/jobs/{jid}/approve")
    if not record("B3", s == 200, f"승인 {s} {ap if s == 200 else problem(ap)}"):
        return
    ctx["deviceId"], ctx["profileId"] = ap["deviceId"], ap["profileId"]
    s, art = api.get(f"/v1/jobs/{jid}/artifacts")
    sizes = []
    for item in art.get("items", []) if s == 200 else []:
        with urllib.request.urlopen(item["url"], timeout=30) as resp:
            sizes.append(f"{item['kind']} {len(resp.read())}B")
    record("B4", s == 200 and len(sizes) == 4, f"산출물 {s} · {', '.join(sizes)}")


def section_c(api: Api, ctx: dict) -> None:
    dev = ctx.get("deviceId") or "dev_demo_meter_1"
    ctx.setdefault("deviceId", dev)

    def latest():
        s, b = api.get("/v1/devices")
        return (
            next((d for d in b.get("items", []) if d["deviceId"] == dev), None)
            if s == 200
            else None
        )

    d = wait(latest, lambda d: d is not None and d.get("latest"), 60)
    record("C1", bool(d and d.get("latest")), f"설비 {dev} · 상태 {d and d.get('status')} · 최신 {d and d.get('latest')}")  # fmt: skip
    s, pts = api.get(f"/v1/devices/{dev}/points")
    record("C2", s == 200, f"최신값 {s} " + (f"전압 {pts.get('volt')} · 전류 {pts.get('curr')} · {pts.get('status')}" if s == 200 else problem(pts)))  # fmt: skip
    s, hist = api.get(f"/v1/devices/{dev}/history?point=volt&range=30m")
    record("C3", s == 200 and bool(hist.get("series")), f"기록 {s} · 점 {len(hist.get('series') or []) if s == 200 else problem(hist)}")  # fmt: skip
    s, _tw = api.call("PUT", f"/v1/twin/{dev}", {"volt": 228.5})
    got = wait(lambda: api.get(f"/v1/devices/{dev}/points")[1], lambda p: isinstance(p, dict) and abs((p.get("volt") or 0) - 228.5) < 0.01, 30, 2)  # fmt: skip
    record("C4", s == 200 and abs((got or {}).get("volt", 0) - 228.5) < 0.01, f"전압 228.5로 {s} → 읽은 값 {(got or {}).get('volt')}")  # fmt: skip
    api.call("PUT", f"/v1/twin/{dev}", {"volt": 220.9})
    s, f = api.post(f"/v1/devices/{dev}/faults", {"type": "word_swap"})
    if not record("C5", s == 202, f"고장 주입 {s} {f.get('jobId') if s == 202 else problem(f)}"):
        return
    j = wait(
        lambda: api.get(f"/v1/jobs/{f['jobId']}")[1], lambda j: j.get("status") in FINAL, 15 * 60, 5
    )
    rep = j.get("repair") or {}
    s, tr = api.get(f"/v1/jobs/{f['jobId']}/trace")
    patches = [a.get("patch") for a in tr.get("attempts", [])] if s == 200 else []
    ctx["repaired"] = j.get("status") == "done"
    record("C5", j.get("status") == "done", f"수리 {j.get('status')} · 시도 {rep.get('attempt')} · {rep.get('state')} · 고친 것 {patches[-1:] }")  # fmt: skip


def section_e(api: Api, ctx: dict) -> None:
    dev = ctx.get("deviceId") or "dev_demo_meter_1"

    def ask(prompt: str, **target) -> dict:
        body = {"prompt": prompt, "screen": "review" if target.get("jobId") else "control", "jobId": None, "deviceId": None} | target  # fmt: skip
        s, b = api.post("/v1/chat", body)
        if s != 202:
            return {"status": f"HTTP {s}", "error": problem(b)}
        return wait(
            lambda: api.get(f"/v1/jobs/{b['jobId']}")[1], lambda j: j.get("status") in FINAL, 240, 3
        )

    if ctx.get("jobId"):
        j = ask("확인이 필요했던 포인트는 왜 그랬어?", jobId=ctx["jobId"])
        record("E1", j.get("status") == "done", f"작업 대화 {j.get('status')} · {((j.get('result') or {}).get('answer') or j.get('error'))!s:.120}")  # fmt: skip
    j = ask("지금 전압과 역률 상태를 진단해 줘", deviceId=dev)
    record("E1", j.get("status") == "done", f"설비 대화 {j.get('status')} · {((j.get('result') or {}).get('answer') or j.get('error'))!s:.120}")  # fmt: skip
    s, dg = api.get(f"/v1/devices/{dev}/diagnosis")
    record("E2", s == 200, f"진단 {s} · {(dg.get('finding') if s == 200 else problem(dg))!s:.120}")
    # E6 새 진단 — 운영 Agent가 원인 · 권고까지 채우는지 (코드 진단이면 경보가 없을 때 둘 다 비어 있음)
    before = dg.get("createdAt") if s == 200 else None
    s, acc = api.post(f"/v1/devices/{dev}/diagnosis", {"prompt": "전압 · 역률 추세를 보고 원인과 권고를 붙여 줘"})  # fmt: skip
    if record("E6", s == 202, f"새 진단 {s} {acc.get('jobId') if s == 202 else problem(acc)}"):
        j = wait(
            lambda: api.get(f"/v1/jobs/{acc['jobId']}")[1],
            lambda j: j.get("status") in FINAL,
            240,
            3,
        )
        s, dg = api.get(f"/v1/devices/{dev}/diagnosis")
        new = s == 200 and dg.get("createdAt") != before
        ok = (
            j.get("status") == "done"
            and new
            and bool(dg.get("causes"))
            and bool(dg.get("recommendations"))
        )
        record("E6", ok, f"{j.get('status')} · 원인 {len(dg.get('causes') or [])} · 권고 {len(dg.get('recommendations') or [])} · {dg.get('finding')!s:.100}")  # fmt: skip
    j = ask("최대 수요전력(MAX DEMAND W) 리셋을 제안해 줘", deviceId=dev)
    created = (j.get("result") or {}).get("createdRequestId")
    s, cl = api.get("/v1/control-requests")
    mine = (
        next((c for c in cl.get("items", []) if c["requestId"] == created), None)
        if s == 200
        else None
    )
    record("E3", mine is not None and mine["status"] == "pending", f"제어 제안 {created} · {mine and mine['command']['name']} · 거절 목록 {len(cl.get('blocked', [])) if s == 200 else '-'} · 답 {((j.get('result') or {}).get('answer') or j.get('error'))!s:.100}")  # fmt: skip
    if mine:
        s, dec = api.post(f"/v1/control-requests/{created}/decision", {"decision": "approve"})
        done = wait(lambda: next((c for c in api.get("/v1/control-requests")[1]["items"] if c["requestId"] == created), {}),
                    lambda c: c.get("status") in ("done", "failed"), 60, 2)  # fmt: skip
        record("E4", s == 200 and done.get("status") == "done", f"승인 {s} {dec} → {done.get('status')} · 다시 읽음 {done.get('readback')}")  # fmt: skip
        audit = [a.get("action") for a in done.get("audit") or []]
        record("E4", {"proposed", "approved"} <= set(audit), f"감사 기록 {audit}")
    api.call("PUT", f"/v1/twin/{dev}", {"volt": -5})  # 범위 밖 → 게이트웨이 경보 처리 → 알림
    n = wait(lambda: api.get("/v1/notifications")[1], lambda b: any(i["deviceId"] == dev for i in b.get("items", [])), 60, 3)  # fmt: skip
    mine = [i for i in n.get("items", []) if i["deviceId"] == dev]
    record("E5", bool(mine), f"알림 {len(mine)}건 · {mine[0]['title'] if mine else ''}")
    api.call("PUT", f"/v1/twin/{dev}", {"volt": 220.9})


def section_d(api: Api, ctx: dict) -> None:
    s, sm = api.get("/v1/tests/summary")
    tests = sm.get("tests") or {} if s == 200 else {}
    # C5 고장 시험이 수리 뒤 통과했으면 D1 전체 요약 = 그 마지막(재시험) 결과
    full = (
        sm.get("measured") is True
        and tests.get("total")
        and tests.get("passed") == tests.get("total")
    )
    record("D1", s == 200 and (bool(full) or not ctx.get("repaired")),
           f"시험 요약 {s} · 측정 {sm.get('measured')} · 항목 {tests or problem(sm)} · 보고서 {len(sm.get('reports') or [])}")  # fmt: skip
    s, rg = api.get("/v1/tests/regression")
    record(
        "D2",
        s == 200,
        f"정기 시험 {s} · 실행 {len(rg.get('runs', [])) if s == 200 else problem(rg)}",
    )


def section_f(api: Api, ctx: dict) -> None:
    s, reg = api.get("/v1/registry")
    items = reg.get("items", []) if s == 200 else []
    record("F1", s == 200 and bool(items), f"등록부 {s} · {[(i['profileId'], i['vendor'], i['latestVersion']) for i in items][:3]}")  # fmt: skip
    pid = ctx.get("profileId") or (items[0]["profileId"] if items else "prof_lselectric_gimac1000")
    s, det = api.get(f"/v1/registry/{pid}")
    record("F2", s == 200, f"{pid} {s} · 버전 {[v['version'] for v in det.get('versions', [])] if s == 200 else problem(det)}")  # fmt: skip
    s, idn = api.post("/v1/devices/identify", {"connection": CONN})
    record("F3", s == 200, f"장치 식별 {s} · {idn.get('vendor') if s == 200 else problem(idn)} {idn.get('model') if s == 200 else ''} · 후보 {idn.get('candidates') if s == 200 else ''}")  # fmt: skip
    cands = idn.get("candidates") or [] if s == 200 else []
    if ctx.get(
        "profileId"
    ):  # 이번 연동(제조사 · 모델을 매뉴얼에서 읽음)의 프로파일이 후보에 있어야
        mine = any(c["profileId"] == ctx["profileId"] for c in cands)
        record("F3", mine, f"이번 연동 프로파일 {ctx['profileId']} {'후보에 있음' if mine else '후보에 없음'} ({len(cands)}개 중)")  # fmt: skip
    cand = next(
        (c for c in cands if c["profileId"] == ctx.get("profileId")), cands[0] if cands else {}
    )
    body = {"profileId": cand.get("profileId", pid), "version": cand.get("version", 1),
            "name": f"{E2E} F4 미터 {time.strftime('%H%M%S')}", "site": "main", "floor": "B1", "connection": CONN}  # fmt: skip
    s, made = api.post("/v1/devices", body)
    record("F4", s == 201, f"설비 추가 {s} · {made if s == 201 else problem(made)}")


def run_manifest(args) -> int:
    """시험 매뉴얼 목록의 문서마다 실제 연동(A1 → A2 → A4 → 파이프라인 → 검토 → B3 승인) — 결과 표."""
    manuals = load_manuals(args.manifest)
    if args.list or not args.id:
        for m in manuals:
            print(
                f"{m['id']:40} {m.get('format', ''):6} {m.get('vendor') or '-'} / {m.get('model') or '-'}  {m['path']}"
            )
        return 0
    by_id = {m["id"]: m for m in manuals}
    api, rows = Api(args.base), []
    s, me = api.login()
    if s != 200:
        print(f"개발용 로그인 {s} {me}")
        return 1
    for mid in [x.strip() for x in args.id.split(",") if x.strip()]:
        if mid not in by_id:
            rows.append({"id": mid, "status": "없음", "error": "목록에 없거나 파일이 없음"})
            continue
        m = by_id[mid]
        print(f"▶ {mid} ({Path(m['path']).name})", flush=True)
        device = {"name": f"{E2E} {mid} {time.strftime('%H%M%S')}", "site": "main", "floor": "B2"}
        got = integrate(api, Path(m["path"]), device, CONN, request="전압, 전류, 유효전력, 누적 전력량, 역률, 주파수 연결해 줘",
                        log=lambda x: print(x, flush=True))  # fmt: skip
        if got.get("status") == "failed" and (got.get("error") or {}).get("code") == GUIDED:
            got["status"] = "안내"  # 레지스터 표가 없는 문서 — 사용자 안내 글로 끝남 (오류가 아님)
        rows.append({"id": mid} | got)
        print(json.dumps(rows[-1], ensure_ascii=False, default=str), flush=True)
    print("\n| 문서 | 결과 | 포인트 | 표준 매핑 | 확인 필요 | 걸린 시간(초) | 토큰(입력/출력) | 제조사 / 모델 | 오류 |\n|---|---|---|---|---|---|---|---|---|")  # fmt: skip
    for r in rows:
        tok = r.get("tokens") or {}
        print(f"| {r['id']} | {r.get('status')} | {r.get('points', '-')} | {r.get('mapped', '-')} | {r.get('review', '-')} | "
              f"{round(r['elapsedS']) if r.get('elapsedS') else '-'} | {tok.get('input', '-')}/{tok.get('output', '-')} | "
              f"{r.get('vendor') or '-'} / {r.get('model') or '-'} | {str(r.get('error') or '')[:80].replace('|', '/')} |")  # fmt: skip
    return 0 if all(r.get("status") in ("approved", "안내") for r in rows) else 1


def main() -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument(
        "--doc",
        type=Path,
        help="시험 문서 (PDF · xlsx · csv) 또는 xlsx(fixture로 만든 xlsx). 없으면 시험 매뉴얼 목록의 GIMAC1000",
    )
    ap.add_argument("--only", default="A,B,C,E,D,F", help="돌릴 묶음 (쉼표)")
    ap.add_argument("--base", default=BASE)
    ap.add_argument("--device", help="C · E 묶음을 이 설비로 (A · B 없이 승인된 설비를 다시 볼 때)")
    ap.add_argument(
        "--meter-host",
        default="127.0.0.1",
        help="게이트웨이가 본 가상 미터 주소 (compose: virtual-meter)",
    )
    ap.add_argument(
        "--manifest", help="시험 매뉴얼 목록 (manifest.json · 폴더, 기본 AUTOBRIDGE_SAMPLE_MANUALS)"
    )
    ap.add_argument(
        "--id", help="--manifest의 매뉴얼 id (쉼표) — 매뉴얼마다 A4 → 검토 → B3만 돌리고 결과 표"
    )
    ap.add_argument("--list", action="store_true", help="--manifest 목록만 보기")
    args = ap.parse_args()
    CONN["host"] = args.meter_host
    if args.list or args.id:
        return run_manifest(args)
    only = {x.strip().upper() for x in args.only.split(",")}
    if "A" not in only:
        pass
    elif str(args.doc) == "xlsx":
        args.doc = make_xlsx()
    elif args.doc is None:  # 기본: 가상 미터(GIMAC1000)의 실제 매뉴얼, 없으면 fixture xlsx
        manual = manual_for(*VIRTUAL_METER, load_manuals(args.manifest))
        args.doc = Path(manual["path"]) if manual else make_xlsx()
    api, ctx = Api(args.base), ({"deviceId": args.device} if args.device else {})
    s, me = api.login()
    if not record("G1", s == 200, f"개발용 로그인 {s} {me}"):
        return 1
    if "A" in only:
        section_a(api, args.doc, ctx)
    if "B" in only:
        section_b(api, ctx)
    for name, fn in (("C", section_c), ("E", section_e), ("D", section_d), ("F", section_f)):
        if name in only:
            fn(api, ctx)
    print("\n| 단계 | 결과 | 내용 |\n|---|---|---|")
    for step, result, note in RESULTS:
        print(f"| {step} | {result} | {note.replace('|', '/')} |")
    return 0 if all(r == "통과" for _, r, _ in RESULTS) else 1


if __name__ == "__main__":
    sys.exit(main())
