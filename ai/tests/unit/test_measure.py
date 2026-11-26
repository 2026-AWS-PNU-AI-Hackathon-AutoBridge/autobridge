"""측정 — 정답표 정확도(AI-14 채점) · 켬/끔 · 모델 비교 · autobridge_tests 쓰기 (moto)."""

import json

from autobridge_ai.evaluation import measure as m
from autobridge_ai.evaluation.dry_run import predict_dry_run
from autobridge_ai.store.results import put_summary


def test_accuracy_heatmap_and_rules_off_from_fixture():
    acc = m.accuracy(m.FIXTURE_GOLD, "dev", predict_dry_run)
    assert acc["accuracy"] == {
        "value": 0.9714,
        "rows": 20,
        "cells": 140,
    }  # data/baseline.json과 같음
    assert acc["confidentErrors"] == []  # 규칙 검사가 읽기 오류 4건을 모두 노랑으로
    assert acc["rulesOffConfidentWrong"] == 4  # 노랑을 끄면 4건 모두 확신 오답
    heat = acc["heatmap"]
    assert heat["cols"] == ["번호", "명령", "칸", "형식", "배율", "단위", "이름"]
    assert len(heat["rows"]) == 20 and "30001" in heat["rows"]
    wrong = {(heat["rows"][r], heat["cols"][c]) for r, c in heat["wrong"]}
    # dry_run.READING_ERRORS: 칸 수 · 번호 밀림 · 단위 변환 빠짐 · 단위
    assert wrong == {("30005", "칸"), ("30017", "번호"), ("30025", "배율"), ("30013", "단위")}


def test_rule_check_alone_misses_word_swap(gimac_profile):
    assert m.rule_caught(gimac_profile) == {
        "address_shift",
        "scale",
        "giga_missing",
        "type_mismatch",
    }


def test_model_scores_from_records():
    records = [{"inputTokens": 1_000_000, "outputTokens": 100_000, "latencyMs": 1500}]
    pricing = {
        "models": {
            "claude-haiku-5-5": {"input": 0.1, "output": 0.5, "cacheWrite": 0, "cacheRead": 0}
        }
    }
    docs = predict_dry_run(["gimac1000"])
    runs = [m.ModelRun("global.anthropic.claude-haiku-5-5", records, docs)]
    (row,) = m.model_scores(m.FIXTURE_GOLD, "dev", runs, pricing)
    assert row == {
        "model": "global.anthropic.claude-haiku-5-5",
        "accuracy": 0.9714,
        "elapsedS": 1.5,
        "costUsd": 0.15,
    }
    no_pred = m.model_scores(m.FIXTURE_GOLD, "dev", [m.ModelRun(row["model"], records)], pricing)
    assert no_pred[0]["accuracy"] is None


def test_put_summary_creates_then_updates_own_items(tests_table):
    summary = {
        "scope": "all",
        "measured": True,
        "accuracy": {"value": 0.97, "rows": 20, "cells": 140},
    }
    assert put_summary(summary, tbl=tests_table) == ["measured", "accuracy"]
    summary["accuracy"]["value"] = 0.5
    put_summary(summary, tbl=tests_table)
    item = tests_table.get_item(Key={"scope": "all", "metric": "accuracy"})["Item"]
    assert set(item) == {"scope", "metric", "accuracy"}  # 계약 칸 이름만
    assert float(item["accuracy"]["value"]) == 0.5
    # reports(v1.6)는 metric으로 쓰지 않음 — report#{jobId} 항목(put_report)에서 모음
    assert put_summary(summary | {"reports": []}, tbl=tests_table) == ["measured", "accuracy"]


def test_put_report_writes_all_and_job_scope(tests_table):
    from datetime import UTC, datetime

    from autobridge_ai.store.results import put_report, report_row

    job = {"jobId": "job_1", "device": {"name": "PM-01"}}
    row = report_row(job, True, datetime(2026, 11, 21, 5, 1, 30, tzinfo=UTC))
    assert row == {"jobId": "job_1", "deviceName": "PM-01", "result": "pass",
                   "checkedAt": "2026-11-21T05:01:30.000Z", "evidenceUrl": None}  # fmt: skip
    put_report(row, tbl=tests_table)
    put_report(report_row({"jobId": "job_1", "device": None}, False, datetime.now(UTC)), tbl=tests_table)  # fmt: skip
    items = tests_table.scan()["Items"]
    assert sorted((i["scope"], i["metric"]) for i in items) == [("all", "report#job_1"), ("job_1", "report#job_1")]  # fmt: skip
    assert {(i["report"]["result"], i["report"]["deviceName"]) for i in items} == {
        ("fail", None)
    }  # 덮어씀


def test_cli_writes_measured_summary(tests_table, core_profile, fast_twin, tmp_path, capsys):
    profile = tmp_path / "profile.json"
    profile.write_text(json.dumps(core_profile), encoding="utf-8")
    args = ["--gold", str(tmp_path / "none.csv"), "--profile", str(profile), "--write"]
    assert m.main(args, tbl=tests_table) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["measured"] is True and out["detection"]["caught"] == 5
    items = tests_table.scan()["Items"]
    assert {i["metric"] for i in items} == set(out) - {"scope"}
    rebuilt = {i["metric"]: i[i["metric"]] for i in items}  # 읽는 쪽(Spring)의 조립
    out.pop("scope")
    assert json.loads(json.dumps(rebuilt, default=float)) == out
    assert m.main(["--gold", str(tmp_path / "none.csv"), "--profile", "nope.json"]) == 2
