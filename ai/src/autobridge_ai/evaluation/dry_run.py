"""정답표 · 파이프라인 전 CI dry-run (poe eval --dry-run, AWS 없음).

GIMAC 40줄 fixture에 읽기 오류를 일부러 넣고, 지금 core의 규칙 검사(`validate_profile`)가 잡은 포인트를
노랑("확인 필요" — docs/ai/features/reading.md의 코드 규칙)으로 바꾼 결과를 채점합니다. core 규칙 검사가 약해지면 오류가
초록으로 남아 확신 오답이 늘고, 기준선 비교가 실패합니다."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

from autobridge_ai.contracts.message_models import ProfileDoc
from autobridge_ai.core.validate import validate_profile

DOC_KEY = "gimac1000"
PROFILE = Path("tests/fixtures/profile_gimac1000.json")
EVIDENCE_HEADER = "REGISTER ADDRESS BYTE REGISTER NAME RANGE UNIT FORMAT 속성 SWAP 비고"
# 읽기에서 흔한 오류 (pointId, 칸 경로, 틀린 값) — 모두 dev 줄
READING_ERRORS: tuple[tuple[str, tuple[str, ...], Any], ...] = (
    ("curr_a", ("source", "count"), 1),  # 칸 수
    ("volt_ab", ("source", "address"), 17),  # 번호 한 칸 밀림
    ("power_active_total", ("transform", "expr"), "raw"),  # W → kW 변환 빠짐
    ("volt_b", ("unit",), "kV"),  # 단위
)


def pages_of(profile: dict[str, Any]) -> dict[int, str]:
    """근거 원문을 쪽별로 모은 쪽 글자 (오류를 넣기 전 fixture에서)."""
    pages: dict[int, list[str]] = {}
    for p in profile["points"]:
        pages.setdefault(p["evidence"]["page"], [EVIDENCE_HEADER]).append(p["evidence"]["text"])
    return {n: "\n".join(lines) for n, lines in pages.items()}


def flawed_profile(profile: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(profile)
    by_id = {p["pointId"]: p for p in out["points"]}
    for pid, path, value in READING_ERRORS:
        target = by_id[pid]
        for name in path[:-1]:
            target = target[name]
        target[path[-1]] = value
    return out


def predict_dry_run(doc_keys: list[str]) -> dict[str, dict[str, Any]]:
    """Predict — 오류를 넣은 fixture에 규칙 검사를 돌려 위반 포인트를 노랑으로."""
    if DOC_KEY not in doc_keys:
        return {}
    original = json.loads(PROFILE.read_text(encoding="utf-8"))
    profile = flawed_profile(original)
    issues = validate_profile(ProfileDoc.model_validate(profile), pages_of(original))
    flagged = {i.point_id for i in issues}
    for p in profile["points"]:
        if p["pointId"] in flagged:
            p["confidence"] = "review"
    return {DOC_KEY: profile}
