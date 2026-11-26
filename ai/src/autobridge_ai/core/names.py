"""제조사 · 모델 이름 정규화 — 매뉴얼에서 읽은 이름(core/identity) · 연동 요청(A4) · 장치 식별(43번, F3 · I5)이
한 규칙을 씁니다.

- `name_key`: 비교 키. 글자 · 숫자만 남기고 대소문자를 무시합니다 — "LSELECTRIC" · "LS ELECTRIC" · "ls-electric"가
  같습니다. 등록부 후보(I5) · 이미 저장된 이름도 읽을 때 이 키로 맞춥니다.
- `display_vendor`: 표시 이름. 알려진 제조사는 그 회사가 쓰는 표기로, 모르는 이름은 앞뒤 · 겹친 공백만 정리합니다.
- `display_model`: 모델 표시 이름 (공백만 정리 — 모델 표기는 문서 그대로).
"""

from __future__ import annotations

import re

_NOT_WORD = re.compile(r"[\W_]+")
# 사람이 읽는 표기 — 비교 키가 같으면 이 표기로 보입니다 (평가 매뉴얼 · 가상 미터의 제조사)
KNOWN_VENDORS = (
    "LS ELECTRIC",
    "ABB",
    "Accuenergy",
    "Carlo Gavazzi",
    "Rootech",
    "Schneider Electric",
    "Siemens",
)


def name_key(text: str | None) -> str:
    """비교 키 — 공백 · 대소문자 · 기호 무시."""
    return _NOT_WORD.sub("", text or "").casefold()


_DISPLAY = {name_key(v): v for v in KNOWN_VENDORS}


def _tidy(text: str | None) -> str:
    return " ".join((text or "").split())


def display_vendor(text: str | None) -> str:
    """표시 이름 — 알려진 제조사면 그 표기, 아니면 공백만 정리. 빈 값은 빈 글자."""
    tidy = _tidy(text)
    return _DISPLAY.get(name_key(tidy), tidy)


def display_model(text: str | None) -> str:
    return _tidy(text)


def same_device(
    vendor_a: str | None, model_a: str | None, vendor_b: str | None, model_b: str | None
) -> bool:
    """제조사 · 모델이 같은지 (비교 키로)."""
    return (name_key(vendor_a), name_key(model_a)) == (name_key(vendor_b), name_key(model_b))
