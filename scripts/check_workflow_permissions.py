"""재사용 워크플로 권한 검사.

GitHub는 `uses: ./.github/workflows/x.yml`로 부르는 job의 권한이 불린 워크플로 안 모든 job이
요청하는 권한 이상이어야 실행을 시작한다(`if`로 건너뛸 job도 포함). 모자라면 실행이
startup_failure로 끝나는데, actionlint는 이것을 잡지 못한다.

사용: (cd ai && uv run --frozen python ../scripts/check_workflow_permissions.py)
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

import yaml

WORKFLOWS = Path(__file__).resolve().parent.parent / ".github" / "workflows"
LEVEL = {"none": 0, "read": 1, "write": 2}
Permissions = dict[str, str]


def normalize(raw: Any, fallback: Permissions) -> Permissions:
    """job · 워크플로의 permissions 값을 {범위: 수준}으로 바꾼다. 없으면 fallback을 물려받는다."""
    if raw is None:
        return fallback
    if raw == "read-all":
        return {"*": "read"}
    if raw == "write-all":
        return {"*": "write"}
    if raw == {}:
        return {}
    return {str(k): str(v) for k, v in raw.items()}


def allows(granted: Permissions, scope: str, level: str) -> bool:
    have = granted.get(scope, granted.get("*", "none"))
    return LEVEL[have] >= LEVEL[level]


def load(name: str) -> dict[str, Any]:
    return yaml.safe_load((WORKFLOWS / name).read_text(encoding="utf-8"))


def requested(name: str, seen: frozenset[str] = frozenset()) -> Permissions:
    """불린 워크플로 안 job들이 요청하는 권한의 합(중첩 호출 포함)."""
    if name in seen:
        return {}
    wf = load(name)
    top = normalize(wf.get("permissions"), {})
    total: Permissions = {}
    for job in wf.get("jobs", {}).values():
        perms = normalize(job.get("permissions"), top)
        uses = job.get("uses", "")
        if uses.startswith("./.github/workflows/"):
            perms = {**perms}
            for scope, level in requested(Path(uses).name, seen | {name}).items():
                if LEVEL[level] > LEVEL[perms.get(scope, "none")]:
                    perms[scope] = level
        for scope, level in perms.items():
            if LEVEL[level] > LEVEL[total.get(scope, "none")]:
                total[scope] = level
    return total


def main() -> int:
    errors: list[str] = []
    for path in sorted(WORKFLOWS.glob("*.yml")):
        wf = load(path.name)
        top = normalize(wf.get("permissions"), {"*": "write"})
        for job_name, job in wf.get("jobs", {}).items():
            uses = job.get("uses", "")
            if not uses.startswith("./.github/workflows/"):
                continue
            granted = normalize(job.get("permissions"), top)
            for scope, level in requested(Path(uses).name).items():
                if scope != "*" and not allows(granted, scope, level):
                    errors.append(
                        f"{path.name} job '{job_name}' → {uses}: '{scope}: {level}' 권한이 필요하다"
                    )
    for e in errors:
        print(e, file=sys.stderr)
    if not errors:
        print("워크플로 권한: 이상 없음")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
