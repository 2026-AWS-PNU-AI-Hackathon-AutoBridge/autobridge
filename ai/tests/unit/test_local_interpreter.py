"""로컬 Code Interpreter 대체 — docker 명령 모양 · 파일 주고받기 · 결과 모양 (docker는 부르지 않음)."""

import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

from autobridge_ai.agents import ops_agent
from autobridge_ai.agents.local_interpreter import LocalInterpreter
from autobridge_ai.agents.tools.ops_tools import interpreter_output
from autobridge_ai.settings import Settings


def test_execute_runs_in_isolated_container_and_reads_files(monkeypatch):
    calls = []

    def run(cmd, **kw):
        calls.append(cmd)
        work = Path(cmd[cmd.index("-v") + 1].split(":")[0])
        assert (work / "telemetry.json").read_text() == "[1]"
        (work / "chart.png").write_bytes(b"\x89PNG")
        return SimpleNamespace(stdout="mean 1\n", stderr="", returncode=0)

    monkeypatch.setattr("shutil.which", lambda name: "/usr/bin/docker")
    it = LocalInterpreter(run=run)
    it.upload_file("telemetry.json", "[1]")
    out = interpreter_output(it.execute_code("print('mean 1')"))
    assert out == {"stdout": "mean 1\n", "stderr": "", "exitCode": 0}
    [cmd] = calls
    assert cmd[:2] == ["docker", "run"] and cmd[cmd.index("--network") + 1] == "none"
    assert "--read-only" in cmd and cmd[-3:] == ["python", "-I", "main.py"]
    assert it.download_file("chart.png") == b"\x89PNG"
    assert it.download_file("../outside.txt") is None
    it.stop()
    assert not it.dir.exists()


def test_errors_timeout_and_no_docker(monkeypatch):
    def slow(cmd, **kw):
        raise subprocess.TimeoutExpired(cmd, 60)

    monkeypatch.setattr("shutil.which", lambda name: "/usr/bin/docker")
    it = LocalInterpreter(run=slow)
    assert interpreter_output(it.execute_code("while True: pass"))["exitCode"] == 1
    assert interpreter_output(it.execute_code("x", language="js"))["exitCode"] == 1
    monkeypatch.setattr("shutil.which", lambda name: None)
    assert "docker" in interpreter_output(it.execute_code("print(1)"))["stderr"]
    with pytest.raises(ValueError):
        it.upload_file("../x", "a")
    it.stop()


def test_open_interpreter_is_local_only_in_local_env(monkeypatch):
    monkeypatch.setattr(ops_agent, "get_settings", lambda: Settings(env="local"))
    it = ops_agent.open_interpreter("ap-northeast-2")
    assert isinstance(it, LocalInterpreter)
    it.stop()
