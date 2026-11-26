"""실제 Bedrock 측정 — 켬/끔 조건 · 모델 비교(Haiku vs Sonnet)를 fixture 정답표로 채점. AWS 자격 증명 필요."""

import json
import os
from pathlib import Path

import pytest

from autobridge_ai.evaluation import measure as m
from autobridge_ai.evaluation.onoff import measure_bedrock
from autobridge_ai.settings import get_models

GIMAC = os.environ.get("AUTOBRIDGE_GIMAC_PDF", "")
pytestmark = [
    pytest.mark.eval,
    pytest.mark.skipif(not GIMAC or not Path(GIMAC).is_file(), reason="AUTOBRIDGE_GIMAC_PDF 없음"),
]


def test_onoff_and_model_comparison(gimac_profile):
    pricing = json.loads(m.PRICING.read_text(encoding="utf-8"))
    onoff, models, all_on = measure_bedrock(
        Path(GIMAC), "gimac1000", m.FIXTURE_GOLD, "dev", pricing
    )
    summary = m.measure(
        gimac_profile, gold=m.FIXTURE_GOLD, split="dev", predicted=all_on,
        doc_keys=["gimac1000"], models=models, onoff=onoff,
    )  # fmt: skip
    print(json.dumps(summary, ensure_ascii=False))
    values = {v["name"]: v["value"] for v in summary["onoff"]}
    on = values["전부 켬 · 칸 정확도"]
    assert summary["accuracy"]["value"] == on  # 주 지표 = 전부 켬
    assert on >= 0.9  # 목표: 표준화 정확도 90% 이상
    baseline = values["기준선(챗봇 한 번 호출) · 칸 정확도"]  # null = 출력 한도로 잘림 (측정 실패)
    assert baseline is None or on >= baseline
    assert values["전부 켬 · 확신 오답"] <= values["두 번 읽기 끔 · 확신 오답"]
    assert values["표준 사전 켬 · 3회 달라진 칸"] <= values["표준 사전 끔 · 3회 달라진 칸"]
    for kind in ("이름", "단위"):  # 사전이 이름 · 단위 일치율을 낮추지 않음
        assert values[f"표준 사전 켬 · {kind} 일치율"] >= values[f"표준 사전 끔 · {kind} 일치율"]
    ids = get_models()
    haiku, sonnet = summary["models"]
    assert (haiku["model"], sonnet["model"]) == (ids.reading.model_id, ids.interpret.model_id)
    assert all(r["accuracy"] is not None and r["elapsedS"] > 0 for r in (haiku, sonnet))
    assert 0 < haiku["costUsd"] < sonnet["costUsd"]
    assert summary["measured"] is True and summary["tests"] == {"passed": 24, "total": 24}
