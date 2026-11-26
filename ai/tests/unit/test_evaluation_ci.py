"""CI 정확도 회귀 job — 변경 경로 규칙 · fixture dry-run · 이미지 제외 (AWS 없음)."""

import json
import re
import shlex
from pathlib import Path

import pytest
import yaml

import autobridge_ai.evaluation.dry_run as dry_run
from autobridge_ai.evaluation.__main__ import main

ROOT = Path(__file__).parents[2]


def _ci_eval_job():
    return yaml.safe_load((ROOT.parent / ".github/workflows/ai.yml").read_text(encoding="utf-8"))[
        "jobs"
    ]["eval"]


def _fixture_args():
    step = next(s for s in _ci_eval_job()["steps"] if "fixture" in s.get("if", "") and "run" in s)
    return shlex.split(step["run"].split("poe eval", 1)[1].replace("\\\n", " "))


@pytest.mark.parametrize(
    "path",
    ["src/autobridge_ai/core/validate.py", "src/autobridge_ai/agents/repair_agent.py",
     "config/models.yaml", "data/gold.csv", "data/baseline.json"],
)  # fmt: skip
def test_ci_eval_job_runs_on_core_changes(path):
    script = next(s["run"] for s in _ci_eval_job()["steps"] if s.get("id") == "changed")
    pattern = re.search(r"grep -Eq '([^']+)'", script).group(1)
    assert re.search(pattern, path)
    assert not re.search(pattern, "docs/ai/features/evaluation.md")


def test_ci_dry_run_passes_against_committed_baseline(capsys, monkeypatch):
    monkeypatch.chdir(ROOT)
    args = _fixture_args()
    assert "--dry-run" in args and "--max-drop" in args and "--retry" in args
    baseline = json.loads((ROOT / "data/baseline.json").read_text(encoding="utf-8"))
    assert baseline["gold"] == "tests/fixtures/gold_gimac1000.csv" and baseline["split"] == "dev"
    assert (
        baseline["metrics"]["confidentWrong"] == 0
    )  # 넣은 읽기 오류 4건을 규칙 검사가 모두 노랑으로
    assert main(args) == 0
    assert "통과" in capsys.readouterr().out


def test_ci_dry_run_fails_when_core_rule_check_gets_weaker(capsys, monkeypatch):
    """core/validate.py가 오류를 놓치게 바뀌면 같은 CI 명령이 실패합니다 (재채점 뒤에도)."""
    monkeypatch.chdir(ROOT)
    real = dry_run.validate_profile

    def misses_count(doc, pages, *a, **kw):
        return [i for i in real(doc, pages, *a, **kw) if i.code != "COUNT"]

    monkeypatch.setattr(dry_run, "validate_profile", misses_count)
    assert main(_fixture_args()) == 1
    assert "확신 오답 0 → 1건" in capsys.readouterr().out
    monkeypatch.setattr(dry_run, "validate_profile", lambda *a, **kw: [])
    assert main(_fixture_args()) == 1


def test_data_and_tests_are_not_in_images():
    ignored = (ROOT / ".dockerignore").read_text(encoding="utf-8").split()
    assert {"data/", "tests/"} <= set(ignored)
    for dockerfile in (ROOT / "docker").glob("*/Dockerfile"):
        assert not re.search(r"^COPY\s+(\.|data|tests)\b", dockerfile.read_text(), re.M)
