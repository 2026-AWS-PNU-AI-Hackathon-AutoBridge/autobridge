"""로컬 전용 Code Interpreter 대체 — AgentCore Code Interpreter 대신 네트워크 없는 Docker 컨테이너에서 실행.

운영 Agent의 run_analysis는 AWS에서 AgentCore Code Interpreter(격리된 세션)를 쓴다. 로컬(`AUTOBRIDGE_ENV=local`)
에서는 AWS 세션을 만들지 않고, 모델이 쓴 코드를 이 컴퓨터에서 바로 돌리지도 않게 컨테이너에서 실행한다:
네트워크 없음 · 읽기 전용 루트 · 권한(capability) 없음 · 비루트 사용자 · 프로세스 수 · 메모리 · 시간 제한,
작업 폴더만 마운트. 이미지에는 numpy · matplotlib이 없어 순수 파이썬만 된다. 응답 모양은
CodeInterpreter.execute_code와 같다 (ops_tools.interpreter_output이 읽음).
"""

from __future__ import annotations

import contextlib
import os
import shutil
import subprocess
import tempfile
import uuid
from pathlib import Path

# 태그가 바뀌어도 같은 이미지를 쓰게 digest로 고정 (python:3.13-slim)
IMAGE = "python:3.13-slim@sha256:e48f59cdba69a3cbd9ed2cf0f348d90d45a8d350d98134cf1070bc106ee9ed90"
TIMEOUT_S = 60
SCRATCH = "/tmp"  # noqa: S108 — 컨테이너 안의 tmpfs (호스트 경로가 아님)


def _user() -> str:
    """컨테이너 사용자 — 이 컴퓨터 사용자와 같은 번호(마운트한 작업 폴더에 chart.png를 쓰게), root면 nobody."""
    uid, gid = os.getuid(), os.getgid()
    return "65534:65534" if uid == 0 else f"{uid}:{gid}"


def _result(stdout: str, stderr: str, code: int) -> dict:
    content = {"stdout": stdout, "stderr": stderr, "exitCode": code}
    return {"stream": [{"result": {"structuredContent": content, "isError": code != 0}}]}


class LocalInterpreter:
    """CodeInterpreter와 같은 upload_file · execute_code · download_file · stop."""

    def __init__(self, image: str = IMAGE, run=subprocess.run) -> None:
        self.image, self._run = image, run
        self.dir = Path(tempfile.mkdtemp(prefix="ab-interp-"))

    def _path(self, path: str) -> Path:
        target = (self.dir / path).resolve()
        if self.dir.resolve() not in target.parents:
            raise ValueError(f"작업 폴더 밖의 파일입니다: {path}")
        return target

    def upload_file(self, path: str, content: str | bytes, description: str = "") -> dict:
        data = content.encode("utf-8") if isinstance(content, str) else content
        self._path(path).write_bytes(data)
        return {"ok": True}

    def execute_code(
        self, code: str, language: str = "python", clear_context: bool = False
    ) -> dict:
        if language != "python":
            return _result("", f"로컬 인터프리터는 python만 실행합니다: {language}", 1)
        if shutil.which("docker") is None:
            return _result("", "로컬 인터프리터에 docker가 필요합니다", 1)
        self._path("main.py").write_text(code, encoding="utf-8")
        name = f"ab-interp-{uuid.uuid4().hex[:12]}"
        cmd = [
            "docker", "run", "--rm", "--name", name,
            "--network", "none", "--memory", "512m", "--cpus", "1", "--pids-limit", "64",
            "--read-only", "--tmpfs", SCRATCH, "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges", "--user", _user(),
            "-v", f"{self.dir}:/work", "-w", "/work", "-e", f"MPLCONFIGDIR={SCRATCH}",
            self.image, "python", "-I", "main.py",
        ]  # fmt: skip
        try:
            done = self._run(cmd, capture_output=True, text=True, timeout=TIMEOUT_S, check=False)
        except subprocess.TimeoutExpired:
            # docker CLI만 끝나고 컨테이너는 계속 돎 — 이름으로 멈춤 (--rm이 지움)
            # 이미 끝났거나 docker가 답하지 않으면 그대로 — 결과는 시간 초과
            with contextlib.suppress(subprocess.SubprocessError, OSError):
                self._run(["docker", "kill", name], capture_output=True, timeout=10, check=False)
            return _result("", f"{TIMEOUT_S}초 안에 끝나지 않았습니다", 1)
        return _result(done.stdout, done.stderr, done.returncode)

    def download_file(self, path: str) -> bytes | None:
        try:
            return self._path(path).read_bytes()
        except (FileNotFoundError, ValueError):
            return None

    def stop(self) -> bool:
        shutil.rmtree(self.dir, ignore_errors=True)
        return True
