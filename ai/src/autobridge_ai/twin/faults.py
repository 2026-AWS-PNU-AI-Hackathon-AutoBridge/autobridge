"""고장 5종 — 어댑터 사본(프로파일 복사본)에 흔한 실수를 일부러 넣습니다 (docs/ai/features/twin-test.md 6-3절).

이름은 계약 FaultRequest.type 값입니다. 원본 프로파일은 바꾸지 않습니다.
"""

from __future__ import annotations

import ast
import copy
from collections.abc import Callable, Sequence
from typing import Any

from autobridge_ai.twin.run_twin_test import run_twin_test


def _word_swap(point: dict) -> None:  # 순서 뒤집기
    if point["source"]["count"] == 2:
        point["source"]["wordOrder"] = "CDAB" if point["source"]["wordOrder"] == "ABCD" else "ABCD"


def _address_shift(point: dict) -> None:  # 번호 밀림 (30001 → 0에서 1을 빼지 않음)
    point["source"]["address"] += 1


def _names(node: ast.AST) -> set[str]:
    return {n.id for n in ast.walk(node) if isinstance(n, ast.Name)}


def _rewrite(point: dict, drop: Callable[[ast.BinOp], ast.expr | None]) -> None:
    """계산식을 구문으로 읽어 `drop`이 고른 항으로 바꿉니다 (공백 · 숫자 표기와 무관). 바뀐 게 없으면 그대로."""
    changed = False

    def walk(node: ast.expr) -> ast.expr:
        nonlocal changed
        if not isinstance(node, ast.BinOp):
            return node
        node.left, node.right = walk(node.left), walk(node.right)
        if (keep := drop(node)) is not None:
            changed = True
            return keep
        return node

    tree = walk(ast.parse(point["transform"]["expr"], mode="eval").body)
    if changed:
        point["transform"]["expr"] = ast.unparse(tree)


def _drop_scale(
    node: ast.BinOp,
) -> ast.expr | None:  # raw쪽 × 상수 · 상수 × raw쪽 · raw쪽 ÷ 상수 → raw쪽
    pairs = [(node.left, node.right)]
    if isinstance(node.op, ast.Mult):
        pairs.append((node.right, node.left))
    elif not isinstance(node.op, ast.Div):
        return None
    for keep, other in pairs:
        if isinstance(other, ast.Constant) and "raw" in _names(keep):
            return keep
    return None


def _drop_giga(node: ast.BinOp) -> ast.expr | None:  # raw쪽 ± giga항 · giga항 + raw쪽 → raw쪽
    pairs = [(node.left, node.right)]
    if isinstance(node.op, ast.Add):
        pairs.append((node.right, node.left))
    elif not isinstance(node.op, ast.Sub):
        return None
    for keep, other in pairs:
        if "giga" in _names(other) and "raw" not in _names(other) and "raw" in _names(keep):
            return keep
    return None


def _scale(point: dict) -> None:  # 배율 오류 (W → kW 배율 빠뜨림)
    _rewrite(point, _drop_scale)


def _giga_missing(point: dict) -> None:  # Giga 누락
    _rewrite(point, _drop_giga)


def _type_mismatch(point: dict) -> None:  # 자료형 오류 (F004 실수를 F037 정수로)
    if point["source"]["type"] == "float32":
        point["source"]["type"] = "uint32"


FAULTS: dict[str, Callable[[dict], None]] = {
    "word_swap": _word_swap,
    "address_shift": _address_shift,
    "scale": _scale,
    "giga_missing": _giga_missing,
    "type_mismatch": _type_mismatch,
}


def inject(profile: dict, fault: str) -> dict:
    """고장 하나를 넣은 사본. 모든 포인트에 적용하고, 하나도 안 바뀌면 ValueError."""
    broken = copy.deepcopy(profile)
    for point in broken["points"]:
        FAULTS[fault](point)
    if broken == profile:
        raise ValueError(f"고장 {fault}가 이 프로파일에서 바뀌는 칸이 없습니다")
    return broken


def run_fault_matrix(profile: dict, faults: Sequence[str] = tuple(FAULTS)) -> dict:
    """고장마다 사본을 시험 → 계약 Detection {caught, total, matrix: DetectRow[]}."""
    from autobridge_ai.twin.generic import twin_scenarios, uses_virtual_meter

    # 일반 가상 미터는 고장 전 원본 칸 배치대로 값을 내야 고장이 보임 (GIMAC 가상 미터는 배치가 고정)
    kw: dict[str, Any] = (
        {} if uses_virtual_meter(profile) else {"scenarios": twin_scenarios(profile)}
    )
    rows, caught = [], 0
    for fault in faults:
        result = run_twin_test(inject(profile, fault), **kw)
        rows.append({"fault": fault, **result.caught})  # 계약 DetectRow
        caught += not result.ok
    return {"caught": caught, "total": len(faults), "matrix": rows}
