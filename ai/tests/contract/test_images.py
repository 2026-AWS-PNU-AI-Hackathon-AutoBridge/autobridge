"""이미지 5종 — 최상위 .github/workflows/ai.yml image job이 5종을 정한 플랫폼으로 빌드하고, Dockerfile CMD가 실제 모듈을 가리키는지.

5종 모두 실행 모듈이 있어 모두 검사합니다 (runtime은 수리 · 운영 겸용 `runtime.app`).
"""

import importlib
import importlib.util
import json
from pathlib import Path

import pytest
import yaml

pytestmark = pytest.mark.contract

ROOT = Path(__file__).resolve().parents[2]
PLATFORMS = {
    "api": "linux/amd64",
    "edge": "linux/amd64",
    "meter": "linux/amd64",
    "steps": "linux/amd64",
    "runtime": "linux/arm64",
}


def cmd(target: str) -> list[str]:
    lines = (ROOT / "docker" / target / "Dockerfile").read_text(encoding="utf-8").splitlines()
    return json.loads([line for line in lines if line.startswith("CMD ")][-1][4:])


def entry(argv: list[str]) -> tuple[str, str | None]:
    """CMD → (모듈, 속성). python -m 모듈 · uvicorn 모듈:속성 · Lambda 모듈.함수."""
    if argv[:2] == ["python", "-m"]:
        return argv[2], None
    if argv[0] == "uvicorn":
        module, attr = argv[1].split(":")
        return module, attr
    assert len(argv) == 1, f"모르는 CMD 형식: {argv}"
    module, attr = argv[0].rsplit(".", 1)
    return module, attr


def spec(module: str):
    try:
        return importlib.util.find_spec(module)
    except ModuleNotFoundError:  # 상위 패키지도 없음
        return None


def test_ci_builds_five_images_on_planned_platforms():
    ci = yaml.safe_load((ROOT.parent / ".github/workflows/ai.yml").read_text(encoding="utf-8"))
    for job in ("image", "publish"):
        matrix = ci["jobs"][job]["strategy"]["matrix"]["include"]
        assert {m["target"]: m["platform"] for m in matrix} == PLATFORMS, job
    assert {p.name for p in (ROOT / "docker").iterdir() if p.is_dir()} == set(PLATFORMS)


@pytest.mark.parametrize("target", sorted(PLATFORMS))
def test_dockerfile_cmd_points_to_real_module(target):
    module, attr = entry(cmd(target))
    found = spec(module)
    assert found is not None, f"{target}: CMD 모듈 {module}이 없습니다"
    if attr is None:  # python -m — 실행 진입점이 있어야 함
        assert found.origin is not None, f"{target}: {module}의 파일 위치를 모릅니다"
        source = Path(found.origin).read_text(encoding="utf-8")
        assert 'if __name__ == "__main__":' in source, f"{module}에 실행 진입점이 없습니다"
    else:
        assert callable(getattr(importlib.import_module(module), attr, None)), f"{module}.{attr}"
