"""최소 어댑터 — ProfileDoc(camelCase dict)대로 Modbus 칸을 읽어 값으로 바꿉니다 (docs/ai/features/twin-test.md 6-2절).

`read(fc, address, count)`만 받는 순수 함수라 게이트웨이(edge/)도 같은 함수를 씁니다."""

from __future__ import annotations

import ast
import struct
from collections.abc import Callable
from dataclasses import dataclass
from operator import add, mul, sub, truediv

TYPES = {"uint16": ">H", "int16": ">h", "uint32": ">I", "int32": ">i", "float32": ">f",
         "uint64": ">Q", "int64": ">q", "float64": ">d"}  # fmt: skip
_OPS = {ast.Add: add, ast.Sub: sub, ast.Mult: mul, ast.Div: truediv}


class ReadError(Exception):
    """통신 오류 — Modbus 예외 응답(code) 또는 응답 없음(code=None)."""

    def __init__(self, code: int | None = None) -> None:
        super().__init__(f"Modbus 오류 {code}" if code else "응답 없음")
        self.code = code


ReadFn = Callable[[int, int, int], list[int]]


@dataclass(frozen=True)
class PointRead:
    point_id: str
    raw: float | None = None  # 칸 값 (범위 검사 대상)
    value: float | None = None  # 계산식을 거친 값 (화면 단위)
    error: str | None = None


def decode(words: list[int], type_: str, word_order: str = "ABCD") -> float:
    fmt = TYPES[type_]
    words = list(words[: struct.calcsize(fmt) // 2])
    if word_order == "CDAB":
        words.reverse()
    return struct.unpack(fmt, struct.pack(f">{len(words)}H", *words))[0]


def evaluate(expr: str, **names: float) -> float:
    """계산식(raw · giga · 숫자 · + - * / · 괄호)만 계산합니다. 그 밖은 ValueError."""

    def ev(node: ast.AST) -> float:
        if isinstance(node, ast.Constant) and isinstance(node.value, int | float):
            return node.value
        if isinstance(node, ast.Name) and node.id in names:
            return names[node.id]
        if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
            return _OPS[type(node.op)](ev(node.left), ev(node.right))
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
            return -ev(node.operand)
        raise ValueError(f"계산식에 쓸 수 없는 것: {ast.dump(node)}")

    return ev(ast.parse(expr, mode="eval").body)


def read_points(read: ReadFn, profile: dict) -> dict[str, PointRead]:
    """readBlocks를 먼저 읽고, Giga를 쓰는 포인트는 '카운터 → 전력량 → 카운터'로 다시 읽습니다."""
    cache: dict[tuple[int, int], int] = {}
    points = profile["points"]

    def fetch(fc: int, address: int, count: int) -> list[int]:
        if any((fc, address + i) not in cache for i in range(count)):
            cache.update({(fc, address + i): w for i, w in enumerate(read(fc, address, count))})
        return [cache[(fc, address + i)] for i in range(count)]

    silent = False  # 장비가 답하지 않음(응답 없음) — 남은 칸을 하나씩 읽으며 칸마다 시간 초과를 기다리지 않음
    for start, count, *only in profile["readBlocks"]:
        fcs = {p["source"]["fc"] for p in points if start <= p["source"]["address"] < start + count}
        if only:  # [시작, 칸 수, fc] — 게이트웨이가 나눈 묶음은 그 fc만
            fcs &= set(only)
        for fc in sorted(fcs):  # 같은 주소 범위라도 fc마다 따로 읽음 (계약 readBlocks)
            if silent:
                break
            try:  # 묶음이 거절되면(예외 코드) 포인트마다 따로 읽음
                fetch(fc, start, count)
            except ReadError as exc:
                silent = exc.code is None

    results: dict[str, PointRead] = {}
    for point in points:
        src, expr, pid = point["source"], point["transform"]["expr"], point["pointId"]
        if silent:
            results[pid] = PointRead(pid, error=str(ReadError()))
            continue
        try:
            giga = 0
            words: list[int] = []
            if "giga" in expr:
                g = point["transform"]["inputs"]["giga"]
                for _ in range(2):  # 사이에 카운터가 넘어갔으면 한 번 더
                    before = decode(read(g["fc"], g["address"], 1), g["type"])
                    words = read(src["fc"], src["address"], src["count"])
                    giga = decode(read(g["fc"], g["address"], 1), g["type"])
                    if giga == before:
                        break
            else:
                words = fetch(src["fc"], src["address"], src["count"])
            raw = decode(words, src["type"], src["wordOrder"])
            results[pid] = PointRead(pid, raw, evaluate(expr, raw=raw, giga=giga))
        except ReadError as exc:
            results[pid] = PointRead(pid, error=str(exc))
            silent = exc.code is None
        except (KeyError, ValueError, struct.error, ZeroDivisionError) as exc:
            results[pid] = PointRead(pid, error=f"해석 실패: {exc}")
    return results
