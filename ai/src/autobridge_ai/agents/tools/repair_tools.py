"""수리 Agent 도구 5개의 코드 쪽 — 근거 검사 · 고칠 수 있는 칸 · 시험 횟수 (docs/ai/features/repair-agent.md 6절).

AI는 어떤 도구를 어떤 인자로 부를지만 정합니다. 거절 · 횟수 · 기대값 숨김은 모두 이 코드가 합니다.
"""

from __future__ import annotations

import copy
import json
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from autobridge_ai.contracts.message_models import ProfileDoc
from autobridge_ai.core.validate import (
    _ROW,
    ENUMS,
    TYPE_COUNT,
    errors,
    evidence_in_page,
    linear_terms,
    validate_profile,
)
from autobridge_ai.twin.run_twin_test import TwinTestResult, run_twin_test

# 고칠 수 있는 칸 → (ProfileDoc 안 경로, 근거에 있어야 하는 열쇠말)
FIELDS: dict[str, tuple[str, re.Pattern[str]]] = {
    "wordOrder": ("source.wordOrder", re.compile(r"swap|순서", re.I)),
    "expr": ("transform.expr", re.compile(r"giga|합산", re.I)),
    "scale": (
        "transform.expr",
        re.compile(r"단위|배율|UNIT|(?<![A-Za-z])k?(W|Wh|Var|Varh|VA|VAh)(?![A-Za-z])"),
    ),
    "type": ("source.type", re.compile(r"F\d{3}|FORMAT|형식|자료형|float|int", re.I)),
    "requires": ("requires", re.compile(r"EX|모델|model", re.I)),
    "address": ("source.address", re.compile(r"ADDRESS|주소|번지")),
}
# 포인트의 쪽이 아닌 근거로 받는 줄 (형식 설명 · 각주 · 비고, 수정과 관련된 설정 칸 행)
FOOTNOTE = re.compile(r"^\s*(\*|※|주\s*\)|\(주\)|note\b)", re.I)  # *40000번지는 SWAP 적용치 않음
FORMAT_HEAD = re.compile(r"^\s*F\d{3}\s*$")  # 형식 상세의 한 형식 머리 (F218)
# 형식 설명의 정의 줄 (0x01 - Disable · 0 -> NO · IEEE754 32bit)
DEFINES = re.compile(
    r"0x[0-9A-Fa-f]+\s*(?:[-:=]|->)|\b\d+\s*->|IEEE\s?754|\b\d+\s?bit\b|integer|float", re.I
)
SETTING_REGISTERS = range(40001, 50000)  # 설정 칸 (41009 · 41022 SWAP 설정)
_ROW_NAME = re.compile(r"^\s*\d+\s+\d+\s+\d+\s+(.*?)\s(?:F\d{3}|STRING)\s")  # 표 행의 이름 칸
PAGE_FULL_CHARS = 1500  # 이보다 긴 쪽은 근거 후보 줄만 모델에 보냄 (근거 검사는 전체 쪽 원문으로)
HINTS = re.compile(r"swap|순서|giga|합산|\bEX\b|model|모델|배율|형식", re.I)  # 고칠 칸의 열쇠말
ALIASES = {"supportCondition": "requires"}
ALL = "*"  # 칸 전체에 적용 (wordOrder · type만)


def location(text: str, page_text: str, registers: set[int], keyword: re.Pattern) -> str | None:
    """근거가 든 줄의 종류 — 각주 · 형식 설명 · 설정 칸 (docs/ai/features/repair-agent.md 6-3). 그 밖은 None."""
    head = None  # 지금 줄이 속한 형식 머리의 줄 번호
    for i, line in enumerate(page_text.splitlines()):
        head = i if FORMAT_HEAD.match(line) else None if _ROW.match(line) else head
        if not evidence_in_page(text, line):
            continue
        reg = int(m.group(1)) if (m := _ROW.match(line)) else 0
        name = (n.group(1) if (n := _ROW_NAME.match(line)) else "") if reg else ""
        if kind := (
            "각주"
            if FOOTNOTE.match(line)
            else "형식 설명"
            if head is not None and i > head and DEFINES.search(line)  # 머리 아래 정의 줄만
            else "설정 칸"
            if reg in SETTING_REGISTERS and reg not in registers and keyword.search(name)
            else None
        ):
            return kind
    return None


class RejectedError(ValueError):
    """patch 거절 — 이유를 Agent에게 그대로 돌려줍니다."""


def _get(point: dict, path: str) -> Any:
    node: Any = point
    for key in path.split("."):
        node = node.get(key) if isinstance(node, dict) else None
    return node


def _set(point: dict, path: str, value) -> None:
    *parents, last = path.split(".")
    for key in parents:
        point = point[key]
    point[last] = value


def _scaled_expr(expr: str, scale: float) -> str:
    """a·raw + b·giga 꼴의 raw 계수를 scale로 바꾸고 giga 계수도 같은 비율로 맞춥니다."""
    terms = linear_terms(expr)
    if terms is None or terms[0] == 0:
        raise RejectedError(f"배율을 바꿀 수 없는 식입니다: {expr!r}")
    raw_k, giga_k = terms
    if giga_k:
        return f"(raw + giga * {giga_k / raw_k:g}) * {scale:g}"
    return "raw" if scale == 1 else f"raw * {scale:g}"


@dataclass
class RepairSession:
    """수리 1회의 상태. 프로파일은 사본만 고칩니다."""

    profile: dict
    read_page: Callable[[int], str | None]
    # 앞 시도 patch {pointId, field, before, after}
    history: list[dict] = field(default_factory=list)
    run_test: Callable[[dict], TwinTestResult] = run_twin_test
    pages: dict[int, str | None] = field(default_factory=dict)
    read_pages: set[int] = field(default_factory=set)
    changes: list[dict] = field(default_factory=list)  # 이 시도의 patch
    patch: dict | None = None  # 계약 Patch {path, before, after} (마지막으로 받아들인 것)
    evidence: dict | None = None  # 계약 EvidenceRef {page, row, text}
    retest: TwinTestResult | None = None
    tests_left: int = 0  # patch 뒤 1번
    testing: bool = False  # 재시험을 시작함 → 더 고치거나 시험할 수 없음
    tested_at: float | None = None  # 재시험이 끝난 시각 (time.monotonic)

    def __post_init__(self) -> None:
        self.profile = copy.deepcopy(self.profile)

    def _page(self, page: int) -> str | None:
        if page not in self.pages:
            self.pages[page] = self.read_page(page)
        return self.pages[page]

    def _points(self, point_ids: list[str], name: str) -> list[dict]:
        by_id = {p["pointId"]: p for p in self.profile["points"]}
        if point_ids == [ALL]:
            if name not in ("wordOrder", "type"):
                raise RejectedError(f"'*'는 wordOrder · type에만 씁니다 ({name})")
            return [p for p in by_id.values() if name != "wordOrder" or p["source"]["count"] == 2]
        if not point_ids or any(i not in by_id for i in point_ids):
            raise RejectedError(f"없는 포인트입니다 (추가 · 삭제는 못 함): {point_ids}")
        return [by_id[i] for i in point_ids]

    # ── 도구 ────────────────────────────────────────────────────────────
    def read_manual_page(self, page: int, find: str = "") -> str:
        """긴 쪽은 근거 후보 줄(열쇠말 · 각주 · 형식 설명, 다른 표 행은 뺌 · find가 든 줄)만 원문 그대로 돌려줌."""
        text = self._page(page)
        if text is None:
            return f"{page}쪽 글자가 없습니다."
        self.read_pages.add(page)
        if len(text) <= PAGE_FULL_CHARS:
            return f'<document page="{page}">\n{text}\n</document>'
        # 미분류 포인트(실제 매뉴얼은 모든 표 행)의 행은 '다른 표 행'으로 봄 — 아니면 긴 쪽이 통째로 감
        lines = text.splitlines()
        regs = {
            p["source"]["register"] for p in self.profile["points"] if p["kind"] != "unclassified"
        }

        def other_row(ln: str) -> bool:  # 프로파일 포인트도 설정 칸도 아닌 표 행 (고조파 등)
            return (
                bool(m := _ROW.match(ln))
                and int(m.group(1)) not in regs
                and int(m.group(1)) not in SETTING_REGISTERS
            )

        keep = [
            ln
            for ln in lines
            if (find and find in ln)
            or (
                not other_row(ln)
                and (
                    HINTS.search(ln)
                    or FOOTNOTE.match(ln)
                    or FORMAT_HEAD.match(ln)
                    or DEFINES.search(ln)
                )
            )
        ]
        return (
            f'<document page="{page}" lines="{len(keep)}/{len(lines)}">\n'
            + "\n".join(keep)
            + "\n</document>"
        )

    def lookup_profile(self, point_id: str = "") -> dict:
        if point_id:
            point = next((p for p in self.profile["points"] if p["pointId"] == point_id), None)
            return point or {"error": f"{point_id} 포인트가 없습니다"}
        rows = [
            {
                "pointId": p["pointId"],
                **{k: p["source"][k] for k in ("register", "type", "wordOrder")},
                "expr": p["transform"]["expr"],
                "page": p["evidence"]["page"],
            }
            for p in self.profile["points"]
        ]
        last = self.retest.for_agent() if self.retest else None
        return {"points": rows, "readBlocks": self.profile["readBlocks"], "lastTest": last}

    def validate_profile(self) -> dict:
        pages = {
            n: t
            for n in {p["evidence"]["page"] for p in self.profile["points"]}
            if (t := self._page(n)) is not None
        }
        found = errors(validate_profile(ProfileDoc.model_validate(self.profile), pages))
        issues = [{"code": i.code, "pointId": i.point_id, "message": i.message} for i in found]
        return {"errors": len(issues), "issues": issues[:20]}

    def run_twin_test(self) -> dict:
        if self.testing or self.tests_left < 1:
            reason = "이미 1번 시험했습니다" if self.testing else "patch_profile로 고친 뒤에만"
            return {"rejected": f"run_twin_test는 patch 뒤 1번만 부를 수 있습니다 — {reason}"}
        self.tests_left, self.testing = 0, True
        self.retest = self.run_test(self.profile)
        self.tested_at = time.monotonic()
        return self.retest.for_agent()  # 실패 종류와 읽은 값만 (기대값 없음)

    def patch_profile(
        self, point_ids: list[str], name: str, value: str, page: int, text: str, reason: str
    ) -> dict:
        try:
            return self._patch(point_ids, ALIASES.get(name, name), value, page, text, reason)
        except RejectedError as exc:
            return {"ok": False, "rejected": str(exc)}

    def _patch(self, point_ids, name, value, page, text, reason) -> dict:
        if self.testing:
            raise RejectedError("재시험을 시작한 뒤에는 고칠 수 없습니다")
        if name not in FIELDS:
            raise RejectedError(f"고칠 수 없는 칸입니다: {name} (허용: {', '.join(FIELDS)})")
        path, keyword = FIELDS[name]
        points = self._points(point_ids, name)
        self._check_evidence(points, name, page, text, keyword)
        changes = []
        for point in points:
            before = _get(point, path)
            after = self._value(point, name, value)
            if after == before:
                continue
            # 같은 경로로 비교 (scale · expr = transform.expr)
            tried = self.history + self.changes
            if any(
                c["pointId"] == point["pointId"]
                and FIELDS.get(c["field"], (c["field"],))[0] == path
                and c["before"] == after
                for c in tried
            ):
                raise RejectedError(
                    f"{point['pointId']}.{name}를 앞 시도의 값으로 되돌리는 patch입니다"
                )
            changes.append(
                {"pointId": point["pointId"], "field": name, "before": before, "after": after}
            )
        if not changes:
            raise RejectedError("바뀌는 칸이 없습니다")
        by_id = {p["pointId"]: p for p in self.profile["points"]}
        for c in changes:
            _set(by_id[c["pointId"]], path, c["after"])
        self.changes += changes
        # 계약 Patch {path, before, after}: 실제로 바뀐 포인트만 경로에 (모두 바뀌었을 때만 *), 값이 다르면 목록
        whole = point_ids == [ALL] and len(changes) == len(points)
        target = ALL if whole else ",".join(c["pointId"] for c in changes)
        vals = {
            k: [json.dumps(c[k], ensure_ascii=False).strip('"') for c in changes]
            for k in ("before", "after")
        }
        self.patch = {"path": f"points[{target}].{path}"} | {
            k: v[0] if len(set(v)) == 1 else json.dumps(v, ensure_ascii=False)
            for k, v in vals.items()
        }
        self.evidence = {"page": page, "row": None, "text": text}
        self.tests_left = 1
        return {"ok": True, "changed": len(changes), "patch": self.patch, "reason": reason}

    def _check_evidence(self, points, name, page, text, keyword) -> None:
        """근거 검사 3가지: 원문에 있음 · 그 포인트의 쪽 또는 읽은 형식 설명 · 각주 · 비고 · 열쇠말."""
        if not text.strip():
            raise RejectedError("근거 문장이 없습니다")
        page_text = self._page(page)
        if page_text is None or not evidence_in_page(text, page_text):
            raise RejectedError(f"근거 문장이 {page}쪽 원문에 없습니다")
        # 고치는 포인트의 행만 뺀다 — 실제 매뉴얼 프로파일은 설정 칸(41009 · 41022 SWAP)도 미분류 포인트로 담고
        # 있어, 프로파일 전체 번호를 빼면 SWAP 설정 행 근거가 늘 거절된다
        registers = {p["source"]["register"] for p in points}
        found = page in self.read_pages and location(text, page_text, registers, keyword)
        if not found and (off := [p["pointId"] for p in points if p["evidence"]["page"] != page]):
            raise RejectedError(
                f"근거 위치가 맞지 않습니다: {off[0]}의 쪽이 아니고, read_manual_page로 읽은 쪽의 "
                "각주(* · ※) · 형식 설명(F218 아래 값 정의) · 이 칸과 관련된 설정 칸(4xxxx) 행도 아닙니다"
            )
        if name == "address":
            keyword = re.compile(
                keyword.pattern + "|" + "|".join(str(p["source"]["register"]) for p in points)
            )
        if not keyword.search(text):
            raise RejectedError(f"근거에 {name}의 열쇠말({keyword.pattern})이 없습니다")

    def _value(self, point: dict, name: str, value: str):
        src = point["source"]
        match name:
            case "wordOrder":
                if value not in ENUMS["wordOrder"] or src["count"] != 2:
                    raise RejectedError(
                        f"wordOrder={value!r}는 두 칸 값에 {sorted(ENUMS['wordOrder'])}만"
                    )
                return value
            case "type":
                if TYPE_COUNT.get(value) != src["count"]:
                    raise RejectedError(f"type={value!r}는 칸 수 {src['count']}와 맞지 않습니다")
                return value
            case "expr":
                if linear_terms(value) is None:
                    raise RejectedError(f"지원하지 않는 식입니다: {value!r} (a·raw + b·giga 꼴만)")
                return value
            case "scale":
                try:
                    return _scaled_expr(point["transform"]["expr"], float(value))
                except ValueError as exc:
                    raise RejectedError(str(exc)) from exc
            case "requires":
                return None if value in ("", "null", "None") else {"model": value}
            case "address":  # 수리 전체의 처음 값 ±1 (앞 시도 · 이번 시도 기록의 첫 before)
                first = [
                    c["before"]
                    for c in self.history + self.changes
                    if c["pointId"] == point["pointId"] and c["field"] == "address"
                ]
                origin = first[0] if first else src["address"]
                if not value.lstrip("-").isdigit() or abs(int(value) - origin) > 1:
                    raise RejectedError(f"address는 처음 값 {origin}의 ±1만")
                return int(value)
        raise RejectedError(name)  # pragma: no cover
