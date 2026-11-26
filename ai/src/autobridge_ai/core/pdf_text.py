"""PDF 글자 뽑기 설정 — 낱말 사이 공백이 사라지는 PDF에서 띄어쓰기를 되살림 (코드 100%).

pdfplumber는 글자 사이 틈이 x_tolerance(기본 3pt)보다 넓을 때만 공백을 넣습니다. 작은 글꼴(8pt)로 낱말 간격을
좁게 찍은 PDF는 틈이 2pt 안팎이라 'VoltageL1-N' · 'Theaddressisthedata'처럼 붙어 나와 머리글 · 이름 · 단위를
알아보지 못합니다. 이런 문서만 틈을 글자 크기에 비례해(x_tolerance_ratio) 다시 잽니다. 모든 문서에 비례 틈을
쓰면 한글 조사가 영문 · 숫자에서 떨어져('register는' → 'register 는') 문장 규칙이 깨지므로 문서마다 정합니다.
"""

from __future__ import annotations

import re
import statistics
from collections.abc import Iterable
from functools import lru_cache
from pathlib import Path
from typing import Any

import pdfplumber

# 영문 낱말 평균 길이가 이보다 길면 공백이 사라진 쪽 (보통 5 안팎, 사라지면 11 이상)
GLUED_WORD_LEN = 8.0
SPACE_RATIO = 0.15  # 글자 크기에 대한 틈 비율이 이보다 크면 띄어쓰기 (8pt 글꼴 1.2pt)
MIN_WORDS = 20  # 쪽의 영문 낱말이 이보다 적으면 판정에 쓰지 않음 (표만 있는 쪽)
SAMPLE_PAGES = 24  # 판정에 쓰는 쪽 수 (문서 전체에 고르게)
_WORD = re.compile(r"[A-Za-z]{2,}")


def mean_word_length(text: str) -> float | None:
    """영문 낱말(2글자 이상)의 평균 길이. 낱말이 MIN_WORDS보다 적으면 None."""
    words = _WORD.findall(text)
    return statistics.mean(map(len, words)) if len(words) >= MIN_WORDS else None


def glued(texts: Iterable[str]) -> bool:
    """쪽 글자들의 영문 낱말 평균 길이 중앙값이 GLUED_WORD_LEN을 넘으면 공백이 사라진 문서."""
    means = [m for t in texts if (m := mean_word_length(t)) is not None]
    return bool(means) and statistics.median(means) > GLUED_WORD_LEN


def _sample(n: int, k: int = SAMPLE_PAGES) -> list[int]:
    return sorted({round(i * (n - 1) / max(k - 1, 1)) for i in range(min(n, k))}) if n else []


@lru_cache(maxsize=16)
def _options(path: str, _mtime: int, _size: int) -> tuple[tuple[str, float], ...]:
    with pdfplumber.open(path) as pdf:
        texts = [pdf.pages[i].extract_text() or "" for i in _sample(len(pdf.pages))]
    return (("x_tolerance_ratio", SPACE_RATIO),) if glued(texts) else ()


def text_options(pdf_path: Path | str) -> dict[str, Any]:
    """그 문서의 extract_text · Table.extract 인자. 공백이 사라진 문서면 {'x_tolerance_ratio': 0.15}, 아니면 {}."""
    stat = Path(pdf_path).stat()
    return dict(_options(str(pdf_path), stat.st_mtime_ns, stat.st_size))


def table_settings(options: dict[str, Any]) -> dict[str, Any]:
    """Page.extract_tables의 table_settings (글자 설정은 text_ 접두)."""
    return {f"text_{k}": v for k, v in options.items()}
