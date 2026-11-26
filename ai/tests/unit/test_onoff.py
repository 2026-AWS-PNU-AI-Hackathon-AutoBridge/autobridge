"""켬/끔 · 모델 비교 실측 — 가짜 Bedrock으로 조건마다 같은 정답표 · 같은 채점(실제 core.standardize)인지."""

import csv
import itertools
import json
import logging
from pathlib import Path
from types import SimpleNamespace

import pytest
from botocore.exceptions import ReadTimeoutError

from autobridge_ai.core.parse_pdf import RowCheck, TableRow
from autobridge_ai.evaluation import measure as m
from autobridge_ai.evaluation import onoff
from autobridge_ai.settings import get_models

ALL = list(
    csv.DictReader(m.FIXTURE_GOLD.open(encoding="utf-8"))
)  # 정답표 40줄 = fixture 표 줄 40줄
BY_POS: dict[tuple[int, int | None], dict] = {(int(g["page"]), int(g["line"])): g for g in ALL}
PAGES = sorted({int(g["page"]) for g in ALL})  # 1 · 5 · 6
GROUPS = [[1, 5], [5, 6]]  # 5쪽이 두 묶음에 겹침


def _ai(r: TableRow) -> TableRow:
    """AI 읽기 오류: 30017 형식 F004 → F037(자료형) · 30021 번호를 30O21로 잘못 읽음 (나머지는 그대로)."""
    if r.register_ == "30017":
        return r.model_copy(update={"format": "F037"})
    return r.model_copy(update={"register_": "30O21"}) if r.register_ == "30021" else r


class FakeClient:
    """요청 틀 이름으로 답을 고름. 표준화(standard_choice)는 정답 이름이 보기에 있으면 그것, 없으면 unmapped.
    자유 이름(free_points)은 부를 때마다 다른 이름 · 매뉴얼 단위 그대로, 챗봇은 이름만 틀림."""

    def __init__(self, rows: list[TableRow], baseline_stop: str = "end_turn"):
        self.calls, self.baseline, self.baseline_stop = itertools.count(), [], baseline_stop
        self.names = {r.name: BY_POS[r.page, r.row]["pointId"] for r in rows}

    def converse(self, **kw):
        stop = "end_turn"
        name = kw["outputConfig"]["textFormat"]["structure"]["jsonSchema"]["name"]
        n, text = next(self.calls), kw["messages"][0]["content"][0].get("text", "")
        if name == "standard_choice":
            asked = json.loads(text.split("\n")[1])
            data = {"choices": [self._choose(a) for a in asked]}
        elif name == "free_points":
            asked = [json.loads(x) for x in text.splitlines()[1:]]
            pts = [{"page": a["page"], "line": a["line"], "pointId": f"free{n}_{a['line']}", "unit": a["unit"]} for a in asked]  # fmt: skip
            data = {
                "points": [*pts, {"page": 9, "line": 1, "pointId": "x", "unit": "V"}]
            }  # 묻지 않은 위치
        else:  # bms_points (기준선) — 문서 전체의 줄을 쪽 순서대로
            doc = kw["messages"][0]["content"][0]["document"]
            self.baseline.append((kw["modelId"], doc["source"]["bytes"]))
            self.baseline_max = kw["inferenceConfig"]["maxTokens"]
            if self.baseline_stop == "read_timeout":
                raise ReadTimeoutError(endpoint_url="https://bedrock-runtime/converse")
            data = {"points": [self._chat(g) for g in ALL]}
            stop = self.baseline_stop
        out = {"message": {"content": [{"text": json.dumps(data)}]}}
        return {"output": out, "stopReason": stop, "usage": {"inputTokens": 10, "outputTokens": 5}}

    def _choose(self, a):
        want = self.names.get(a["name"])
        ok = want in {c["pointId"] for c in a["candidates"]}
        return {"row": a["row"], "pointId": want if ok else "unmapped"}

    @staticmethod
    def _chat(g):
        ints = {k: int(g[k]) for k in ("page", "address", "fc", "count")}
        named = {"pointId": "chat_" + g["register"], "unit": g["unit"], "scale": float(g["scale"])}
        return {"register": g["register"], "type": g["type"], **ints, **named}


@pytest.fixture
def fake(gimac_rows):
    return lambda read_timeout=None, **kw: FakeClient(gimac_rows, **kw)  # bedrock_client 자리


@pytest.fixture
def pdf(tmp_path):
    """기준선이 통째로 보내는 매뉴얼 (내용은 가짜)."""
    (path := tmp_path / "manual.pdf").write_bytes(b"%PDF-fake manual")
    return str(path)


@pytest.fixture
def stub_reading(monkeypatch, gimac_rows):
    """코드 표 = fixture 40줄. 두 번 읽기는 대조(30017 · 30021 다름), AI만 읽기는 줄 번호 = 답 안 순서 ·
    1쪽 중간 줄(30003) 하나 빠짐."""
    log = logging.getLogger("autobridge_ai.core.bedrock")
    code = {p: [r for r in gimac_rows if r.page == p] for p in PAGES}
    calls = []

    def parse(pdf, groups, *, client, model):
        calls.append("parse")
        record = {"step": "parse", "modelId": model.model_id, "latencyMs": 2000}
        log.info(json.dumps(record | {"inputTokens": 1_000_000, "outputTokens": 0}))
        rows = []
        for c in gimac_rows:
            a = _ai(c)
            miss = [f for f in ("register_", "format") if getattr(a, f) != getattr(c, f)]
            rows.append(RowCheck(page=c.page, row=c.row, register=c.register_, code_read=c, ai_read=a, mismatches=miss))  # fmt: skip
        return SimpleNamespace(rows=rows)

    def read_ai(pdf, group, *, client, model):
        calls.append("ai")
        got = [_ai(r) for r in gimac_rows if r.page in group and r.register_ != "30003"]
        seen = {}  # row = 답 안에서 그 쪽의 몇 번째 줄 (원문 줄 번호가 아님)
        out = []
        for r in got:
            seen[r.page] = seen.get(r.page, 0) + 1
            out.append(r.model_copy(update={"row": seen[r.page]}))
        return out, []

    monkeypatch.setattr(onoff, "inspect_document", lambda pdf: SimpleNamespace(page_groups=GROUPS))
    monkeypatch.setattr(onoff, "code_lines", lambda pdf: code)
    monkeypatch.setattr(onoff, "parse_pdf_manual", parse)
    monkeypatch.setattr(onoff, "read_ai_rows", read_ai)
    return calls


def two_doc_gold(tmp_path):
    """두 문서 정답표: GIMAC fixture + 같은 줄을 다른 docKey로."""
    lines = m.FIXTURE_GOLD.read_text(encoding="utf-8").splitlines()
    (path := tmp_path / "gold.csv").write_text("\n".join([*lines, *(x.replace(",gimac1000,", ",schneider_pm,") for x in lines[1:])]) + "\n", encoding="utf-8")  # fmt: skip
    return path


def test_place_keeps_original_lines():
    """번호를 잘못 읽은 줄 · 같은 번호 두 자리 · 중간 줄 누락 뒤에도 원문 줄 위치."""
    code = [TableRow(page=2, row=n, register=r) for n, r in enumerate(["30001", "30003", "30005", "30003", "30007"], 1)]  # fmt: skip
    lines = lambda got: [(pos, g) for pos, g in onoff.place(code, got, lambda g: g)]  # noqa: E731
    assert lines(["30001", "30003", "3OOO5", "30003", "30007"]) == [((2, 1), "30001"), ((2, 2), "30003"), ((2, 3), "3OOO5"), ((2, 4), "30003"), ((2, 5), "30007")]  # fmt: skip
    assert lines(["30001", "30005", "30003", "30007"]) == [((2, 1), "30001"), ((2, 3), "30005"), ((2, 4), "30003"), ((2, 5), "30007")]  # fmt: skip


@pytest.mark.parametrize("two_docs", [False, True], ids=["fixture", "two-docs"])
def test_conditions_scored_with_same_gold(stub_reading, fake, pdf, two_docs, tmp_path):
    """처리한 문서 줄만 채점 — 두 문서 정답표도 숫자가 같음."""
    gold = two_doc_gold(tmp_path) if two_docs else m.FIXTURE_GOLD
    pricing = json.loads(m.PRICING.read_text(encoding="utf-8"))
    client = fake()
    got, models, all_on = onoff.measure_bedrock(
        pdf, "gimac1000", gold, "dev", pricing, client=client
    )
    ids = get_models()  # 기준선: Sonnet(interpret)에 PDF 통째로 한 번
    assert client.baseline == [(ids.interpret.model_id, b"%PDF-fake manual")]
    assert client.baseline_max == onoff.BASELINE_MAX_TOKENS == 64000  # 기준선만 출력 한도를 올림
    assert {r.key for r in all_on} == {("gimac1000", *pos) for pos in BY_POS}  # (docKey, 쪽, 줄)
    values = {v["name"]: v["value"] for v in got}
    assert values == {
        "기준선(챗봇 한 번 호출) · 칸 정확도": 0.8571,  # 이름 20칸 틀림
        "기준선(챗봇 한 번 호출) · 확신 오답": 20,
        # 30O21은 표준화가 번호 체계를 확인하지 못해 포인트 없음(7칸), 30017 자료형 1칸은 초록으로 남음.
        # 30003이 빠진 뒤 줄 · 30O21도 제자리에 놓여 다른 줄은 모두 맞음
        "두 번 읽기 끔 · 칸 정확도": 0.9429,
        "두 번 읽기 끔 · 확신 오답": 1,
        # 자유 이름 20칸 + 매뉴얼 단위 그대로(W → kW 등 10칸) 틀림, 노랑이 아닌 15줄이 확신 오답
        # (EX 전용 칸은 지원 조건으로만 남고 노랑이 아님)
        "표준 사전 끔 · 칸 정확도": 0.7857,
        "표준 사전 끔 · 확신 오답": 15,
        "전부 켬 · 칸 정확도": 1.0,  # 두 번 읽기가 다른 칸은 노랑, 표준화는 코드 표 값
        "전부 켬 · 확신 오답": 0,
        "표준 사전 켬 · 3회 달라진 칸": 0,
        "표준 사전 끔 · 3회 달라진 칸": 20,
        # 이름 · 단위 일치율 (perField): 끔은 이름 0줄 · 단위는 매뉴얼 단위가 화면 단위와 같은 10줄만
        "표준 사전 켬 · 이름 일치율": 1.0,
        "표준 사전 켬 · 단위 일치율": 1.0,
        "표준 사전 끔 · 이름 일치율": 0.0,
        "표준 사전 끔 · 단위 일치율": 0.5,
    }
    assert [r["model"] for r in models] == [ids.reading.model_id, ids.interpret.model_id]
    haiku, sonnet = models
    assert haiku == {
        "model": ids.reading.model_id,
        "accuracy": 1.0,
        "elapsedS": 2.0,
        "costUsd": 0.1,
    }
    assert sonnet["accuracy"] == 1.0 and sonnet["costUsd"] == 2.0


@pytest.mark.parametrize("real_gold", [False, True], ids=["fixture-gold", "real-gold"])
def test_cli_manual_only_writes_d1_from_bedrock(
    stub_reading, fake, pdf, monkeypatch, core_profile, fast_twin, tmp_path, capsys, tests_table, real_gold
):  # fmt: skip
    """--manual만으로 D1 생성 · 저장 — 주 지표도 전부 켬 결과 (파이프라인 · --predictions 없이)."""
    monkeypatch.setattr(onoff, "bedrock_client", fake)
    monkeypatch.setattr(m, "predict_with_pipeline", None)  # 부르면 실패
    profile = tmp_path / "profile.json"
    profile.write_text(json.dumps(core_profile), encoding="utf-8")
    gold = two_doc_gold(tmp_path) if real_gold else tmp_path / "none.csv"  # 없으면 fixture
    args = ["--gold", str(gold), "--profile", str(profile), "--manual", f"gimac1000={pdf}"]
    assert m.main([*args, "--write"], tbl=tests_table) == 0
    out = json.loads(capsys.readouterr().out)
    # 전부 켬(core.standardize) 결과로 채점 — fixture dry-run(0.9714 · 틀린 칸 4개)이 아님
    assert out["accuracy"] == {"value": 1.0, "rows": 20, "cells": 140}
    assert out["confidentErrors"] == [] and out["heatmap"]["wrong"] == []
    assert len(out["heatmap"]["rows"]) == 20
    assert len(out["models"]) == 2 and all(r["accuracy"] == 1.0 for r in out["models"])
    names = [v["name"] for v in out["onoff"]]
    assert names[:2] == ["가상 미터 시험 끔 · 고장 탐지", "가상 미터 시험 켬 · 고장 탐지"]
    assert "전부 켬 · 칸 정확도" in names and not any(n.startswith("규칙 검사") for n in names)
    match = {v["name"]: v["value"] for v in out["onoff"] if v["name"].endswith("일치율")}
    assert match == {
        "표준 사전 켬 · 이름 일치율": 1.0, "표준 사전 켬 · 단위 일치율": 1.0,
        "표준 사전 끔 · 이름 일치율": 0.0, "표준 사전 끔 · 단위 일치율": 0.5,
    }  # fmt: skip
    items = tests_table.scan()["Items"]
    stored = {i["metric"]: i[i["metric"]] for i in items}
    out.pop("scope")
    assert json.loads(json.dumps(stored, default=float)) == out
    saved = {v["name"]: float(v["value"]) for v in stored["onoff"] if v["name"].endswith("일치율")}
    assert saved == match  # autobridge_tests의 onoff 항목에도


def test_no_gold_rows_stops_before_bedrock(
    stub_reading, monkeypatch, tmp_path, capsys, tests_table
):
    """없는 docKey · 줄이 없는 split → 두 값이 든 오류, Bedrock 호출 · D1 출력 · 저장 없음, 종료 코드 2."""
    monkeypatch.setattr(onoff, "bedrock_client", lambda: pytest.fail("Bedrock을 불렀음"))
    dev_only = tmp_path / "dev.csv"
    lines = m.FIXTURE_GOLD.read_text(encoding="utf-8").splitlines()
    dev_only.write_text("\n".join([lines[0], *(x for x in lines[1:] if x.endswith(",dev"))]) + "\n", encoding="utf-8")  # fmt: skip
    for gold, doc_key, split in (
        (m.FIXTURE_GOLD, "nope", "dev"),
        (dev_only, "gimac1000", "sealed"),
    ):
        with pytest.raises(ValueError, match=f"docKey='{doc_key}' · split='{split}'"):
            onoff.measure_bedrock(Path("x.pdf"), doc_key, gold, split, {})
        args = ["--gold", str(gold), "--split", split, "--manual", f"{doc_key}=x.pdf", "--write"]
        assert m.main(args, tbl=tests_table) == 2
        assert capsys.readouterr().out == "" and tests_table.scan()["Items"] == []
    assert stub_reading == []


@pytest.mark.parametrize("stop", ["max_tokens", "read_timeout"])
def test_baseline_cut_off_is_measurement_failure(stub_reading, fake, pdf, stop):
    """기준선 답이 잘리거나 ReadTimeoutError면 다시 묻지 않고 값 null(측정 실패), 다른 조건은 그대로."""
    client = fake(baseline_stop=stop)
    pricing = json.loads(m.PRICING.read_text(encoding="utf-8"))
    got, _, _ = onoff.measure_bedrock(pdf, "gimac1000", m.FIXTURE_GOLD, "dev", pricing, client=client)  # fmt: skip
    values = {v["name"]: v["value"] for v in got}
    assert len(client.baseline) == 1
    assert values["기준선(챗봇 한 번 호출) · 칸 정확도"] is None
    assert values["기준선(챗봇 한 번 호출) · 확신 오답"] is None
    assert values["전부 켬 · 칸 정확도"] == 1.0


def test_measure_client_has_long_read_timeout(clean_env, monkeypatch):
    """측정용 클라이언트는 read_timeout 900초, 파이프라인 기본은 120초 그대로."""
    from autobridge_ai.core.bedrock import bedrock_client

    assert bedrock_client().meta.config.read_timeout == 120
    made = []
    monkeypatch.setattr(onoff, "bedrock_client", lambda **kw: made.append(kw) or pytest.skip())
    with pytest.raises(pytest.skip.Exception):
        onoff.measure_bedrock(Path("x.pdf"), "gimac1000", m.FIXTURE_GOLD, "dev", {})
    assert made == [{"read_timeout": 900}]
    assert bedrock_client(read_timeout=900).meta.config.read_timeout == 900
