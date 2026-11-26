"""매뉴얼 묶음 측정 — 서버 없이 읽기 파이프라인(Inspect → Parse → Standardize → Validate → Generate → TwinTest)을
core 함수로 차례로 돌리고, 정답표(tests/eval/gold/<id>.csv)가 있으면 채점합니다.

    uv run python -m autobridge_ai.evaluation.manuals --id gavazzi-em24-is-protocol-en,abb-m4m-modbus-map-xlsx
    uv run python -m autobridge_ai.evaluation.manuals --id ... --cache .cache/bedrock   # 같은 AI 호출은 다시 쓰기
    uv run python -m autobridge_ai.evaluation.manuals --manifest <다른 목록> --gold-dir <그 정답표 폴더>   # id 없으면 목록 전부

시험 매뉴얼 목록은 --manifest 또는 AUTOBRIDGE_SAMPLE_MANUALS. 실제 Bedrock을 부르고, 결과(프로파일 · 요약)는 --out에.
수리 Agent는 부르지 않습니다 — 가상 시험이 실패하면 status=twin_failed (서버 파이프라인이면 수리 → 사람 확인).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from autobridge_ai.contracts.message_models import Connection1 as Connection
from autobridge_ai.contracts.message_models import Device
from autobridge_ai.core.bedrock import bedrock_client
from autobridge_ai.core.generate import generate_profile
from autobridge_ai.core.identity import identify_device
from autobridge_ai.core.inspect import inspect_document, unreadable_reason
from autobridge_ai.core.notation import document_word_order
from autobridge_ai.core.numbering import document_numbering
from autobridge_ai.core.parse_excel import parse_excel_manual, sheet_texts
from autobridge_ai.core.parse_pdf import combine_reads, page_texts, read_ai_rows
from autobridge_ai.core.standardize import standardize
from autobridge_ai.evaluation.manual_gold import read_manual_gold, score_profile
from autobridge_ai.pipeline.draft import word_order_check
from autobridge_ai.twin.run_twin_test import run_twin_test

GOLD_DIR = Path(__file__).resolve().parents[3] / "tests" / "eval" / "gold"
REQUEST = ("volt_avg", "curr_avg", "power_active_total", "energy_active_import", "pf_total", "freq")
PARSE_WORKERS = 4  # 서버 파이프라인 ParsePages Map 동시 실행 상한과 같게
CONNECTION = {
    "transport": "modbus_tcp",
    "host": "127.0.0.1",
    "port": 5020,
    "slaveId": 1,
    "baud": None,
    "parity": None,
    "deviceInstance": None,
    "pollMs": 2000,
}


class MeteredClient:
    """Bedrock 클라이언트를 감싸 토큰을 세고, cache 폴더가 있으면 같은 요청의 답을 다시 씁니다(측정 반복용)."""

    def __init__(self, client=None, cache: Path | None = None, scope: str = "") -> None:
        self._client, self._cache, self._scope = client, cache, scope
        self._lock = threading.Lock()
        self.input = self.output = self.calls = self.cached = 0

    def _key(self, kw: dict) -> str:
        def default(
            o: Any,
        ) -> str:  # 쪽 PDF 바이트는 만들 때마다 달라 문서(scope) · 쪽 이름으로 가름
            return "<bytes>" if isinstance(o, bytes) else str(o)

        body = json.dumps([self._scope, kw], sort_keys=True, default=default)
        return hashlib.sha256(body.encode()).hexdigest()

    def converse(self, **kw: Any) -> dict:
        path = self._cache / f"{self._key(kw)}.json" if self._cache else None
        if path and path.is_file():
            with self._lock:
                self.cached += 1
            return json.loads(path.read_text(encoding="utf-8"))
        self._client = self._client or bedrock_client()
        resp = self._client.converse(**kw)
        usage = resp.get("usage", {})
        with self._lock:
            self.calls += 1
            self.input += usage.get("inputTokens", 0)
            self.output += usage.get("outputTokens", 0)
        if path:
            keep = {k: resp[k] for k in ("output", "stopReason", "usage") if k in resp}
            path.write_text(json.dumps(keep, ensure_ascii=False), encoding="utf-8")
        return resp


def run_document(path: Path, *, client: MeteredClient, requested=REQUEST) -> dict[str, Any]:
    """문서 하나를 끝까지. 돌려줌: 요약(status · 포인트 수 · 시간 · 토큰 …)과 profile(있으면)."""
    started = time.monotonic()
    found = inspect_document(path)
    out: dict[str, Any] = {"docType": found.doc_type, "reasons": found.reasons}
    if found.doc_type == "text_pdf":
        groups = found.page_groups
        with ThreadPoolExecutor(max(1, min(PARSE_WORKERS, len(groups)))) as pool:
            reads = list(pool.map(lambda g: read_ai_rows(path, g, client=client), groups))
        parsed = combine_reads(path, groups, reads, client=client)
        rows, cells = parsed.rows, []
        texts = page_texts(path)
        pages: dict[int, str] | None = texts
        out |= {"tablePages": len(found.table_pages), "mismatched": parsed.mismatched}
    elif found.doc_type == "excel":
        parsed = parse_excel_manual(path, client=client)
        rows = cells = parsed.rows
        texts, pages = sheet_texts(path), {}
    else:
        return out | {
            "status": "unsupported",
            "guide": unreadable_reason(found),
            "elapsedS": round(time.monotonic() - started, 1),
        }
    numbering, order = document_numbering(texts), document_word_order(texts)
    std = standardize(
        rows, requested=requested, client=client, numbering=numbering, word_order=order
    )
    if not any(p.kind != "unclassified" for p in std.points):
        return out | {
            "status": "no_standard_points",
            "points": len(std.points),
            "elapsedS": round(time.monotonic() - started, 1),
        }
    ident = identify_device(texts, client=client)
    checks = [ident.site_check()] if ident else []
    if std.inferred:
        checks.append(numbering.site_check())
    dumped = [p.model_dump(by_alias=True, mode="json") for p in std.points]
    if check := word_order_check(
        {"points": dumped, "wordOrder": order.__dict__ if order else None}
    ):
        checks.append(check)
    draft = generate_profile(
        std.points,
        profile_id="prof_eval",
        source_doc_hash="sha256:" + hashlib.sha256(path.read_bytes()).hexdigest(),
        device=Device(
            vendor=ident.vendor if ident else "",
            model=ident.model if ident else "",
            kind="elec_meter",
            docVersion="",
        ),
        connection=Connection.model_validate(CONNECTION),
        pages=pages,
        site_checks=checks,
        cells=cells,
        created_at=datetime.now(UTC),
    )
    flagged = {i.point_id for i in draft.issues if i.point_id}
    points = [
        p.model_copy(update={"confidence": "review"}) if p.point_id in flagged else p
        for p in draft.profile.points
    ]
    profile = draft.profile.model_copy(update={"points": points}).model_dump(
        by_alias=True, mode="json"
    )
    try:
        twin = run_twin_test(profile)
        status, twin_note = ("review" if twin.ok else "twin_failed"), twin.summary
    except ValueError as exc:
        status, twin_note = "failed", str(exc)
    return out | {
        "status": status,
        "twin": twin_note,
        "points": len(points),
        "mapped": sum(p.kind != "unclassified" for p in points),
        "review": sum(p.confidence == "review" for p in points),
        "unconfirmed": len(std.unconfirmed),
        "siteChecks": draft.profile.site_checks,
        "issues": dict(Counter(f"{i.code}:{i.level}" for i in draft.issues)),
        "issueSamples": _samples(draft.issues),
        "vendor": ident.vendor if ident else None,
        "model": ident.model if ident else None,
        "elapsedS": round(time.monotonic() - started, 1),
        "profile": profile,
    }


def _samples(issues, per: int = 2) -> list[str]:
    """규칙 검사 결과를 (코드, 수준)마다 몇 개씩 — 무엇이 걸렸는지 보려고."""
    seen: Counter[tuple[str, str]] = Counter()
    out = []
    for i in issues:
        key = (i.code, i.level)
        seen[key] += 1
        if seen[key] <= per:
            out.append(f"{i.code}:{i.level} {i.point_id} {i.message[:100]}")
    return out


def _manuals(spec: str | None) -> dict[str, dict]:
    """목록 id → 항목. 상대 경로(path)는 목록 파일이 있는 폴더 기준 (따로 모은 확인 문서 묶음을 그대로 옮겨 쓰게)."""
    path = Path(spec or os.environ.get("AUTOBRIDGE_SAMPLE_MANUALS", "")).expanduser()
    if not path.is_file():
        raise SystemExit("시험 매뉴얼 목록(--manifest 또는 AUTOBRIDGE_SAMPLE_MANUALS)이 없습니다")
    out = {}
    for m in json.loads(path.read_text(encoding="utf-8")):
        doc = Path(m["path"]).expanduser()
        out[m["id"]] = m | {"path": str(doc if doc.is_absolute() else path.parent / doc)}
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="manuals", description=__doc__)
    ap.add_argument("--id", help="매뉴얼 id (쉼표). 없으면 목록의 모든 문서")
    ap.add_argument("--manifest")
    ap.add_argument("--out", type=Path, default=Path(".local/manuals"))
    ap.add_argument("--cache", type=Path, help="AI 답 저장 폴더 (같은 요청은 다시 부르지 않음)")
    ap.add_argument("--gold-dir", type=Path, default=GOLD_DIR)
    args = ap.parse_args(argv)
    manuals = _manuals(args.manifest)
    args.out.mkdir(parents=True, exist_ok=True)
    if args.cache:
        args.cache.mkdir(parents=True, exist_ok=True)
    table = []
    ids = [x.strip() for x in args.id.split(",") if x.strip()] if args.id else list(manuals)
    for mid in ids:
        client = MeteredClient(cache=args.cache, scope=mid)
        try:
            if mid not in manuals:
                raise KeyError(f"목록에 없는 id: {mid}")
            got: dict[str, Any] = run_document(Path(manuals[mid]["path"]), client=client)
        except Exception as exc:  # 문서마다 결과 표에 남기고 다음 문서로
            got = {"status": "error", "error": f"{type(exc).__name__}: {exc}"}
        got |= {
            "tokens": {"input": client.input, "output": client.output},
            "calls": client.calls,
            "cachedCalls": client.cached,
        }
        profile = got.pop("profile", None)
        gold_path = args.gold_dir / f"{mid}.csv"
        if profile is not None:
            (args.out / f"{mid}.profile.json").write_text(
                json.dumps(profile, ensure_ascii=False, indent=1), encoding="utf-8"
            )
            if gold_path.is_file():
                got["gold"] = score_profile(read_manual_gold(gold_path), profile)
        (args.out / f"{mid}.summary.json").write_text(
            json.dumps(got, ensure_ascii=False, indent=1), encoding="utf-8"
        )
        table.append((mid, got))
        print(
            json.dumps(
                {"id": mid} | {k: v for k, v in got.items() if k != "reasons"}, ensure_ascii=False
            ),
            flush=True,
        )
    print(
        "\n| 문서 | 상태 | 포인트 | 표준 | 확인 필요 | 정답 정확도 | 확신 오답 | 시간(초) | 토큰(입력/출력) |"
    )
    print("|---|---|---|---|---|---|---|---|---|")
    for mid, r in table:
        g = r.get("gold") or {}
        tok = r.get("tokens") or {}
        print(
            f"| {mid} | {r.get('status')} | {r.get('points', '-')} | {r.get('mapped', '-')} | "
            f"{r.get('review', '-')} | {g.get('fieldAccuracy', '-')} | {g.get('confidentWrong', '-')} | "
            f"{r.get('elapsedS', '-')} | {tok.get('input')}/{tok.get('output')} |"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
