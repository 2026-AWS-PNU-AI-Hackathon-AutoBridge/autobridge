"""일반 가상 미터(twin/generic) — GIMAC1000이 아닌 장비 프로파일을 그 프로파일의 칸 배치대로 시험."""

import copy
import json
from pathlib import Path

from autobridge_ai.twin.adapter import decode
from autobridge_ai.twin.faults import inject
from autobridge_ai.twin.generic import (
    GENERIC_SCENARIOS,
    ProfileMeterModel,
    encode,
    twin_scenarios,
    uses_virtual_meter,
)
from autobridge_ai.twin.run_twin_test import run_twin_test
from autobridge_ai.twin.scenarios import SCENARIOS

FIXTURE = Path(__file__).parents[2] / "fixtures" / "profile_gimac1000.json"


def other_vendor() -> dict:
    """GIMAC 프로파일의 핵심 값 4개를 다른 칸 · 자료형으로 옮긴 다른 제조사 장비 (보관 레지스터 8192번대)."""
    profile = json.loads(FIXTURE.read_text(encoding="utf-8"))
    profile["device"] |= {"vendor": "Accuenergy", "model": "AcuRev 1310"}
    layout = {"volt_avg": (8200, "float32", "CDAB"), "curr_avg": (8192, "float32", "ABCD"),
              "power_active_total": (8218, "int32", "ABCD"), "energy_active_import": (16384, "uint32", "ABCD")}  # fmt: skip
    points = []
    for p in profile["points"]:
        if p["pointId"] in layout:
            p = copy.deepcopy(p)
            address, type_, order = layout[p["pointId"]]
            p["source"] |= {"fc": 3, "address": address, "register": 40001 + address, "type": type_, "wordOrder": order}  # fmt: skip
            p["transform"]["expr"] = "raw * 0.001" if p["unit"] in ("kW", "kWh") else "raw"
            points.append(p)
    profile["points"], profile["readBlocks"] = points, []
    return profile


def test_encode_is_decode_inverse():
    for value, type_, order in ((220.9, "float32", "CDAB"), (-75548, "int32", "ABCD"), (70000, "uint16", "ABCD")):  # fmt: skip
        got = decode(encode(value, type_, order), type_, order)
        assert abs(got - min(value, 65535)) < 1e-3 * abs(value)


def test_which_meter():
    gimac = json.loads(FIXTURE.read_text(encoding="utf-8"))
    assert uses_virtual_meter(gimac) and twin_scenarios(gimac) == SCENARIOS
    gimac["device"]["model"] = ""  # 모델을 몰라도 핵심 값 칸이 GIMAC 배치면 GIMAC 가상 미터
    assert uses_virtual_meter(gimac)
    other = other_vendor()
    assert not uses_virtual_meter(other)
    assert [s.name for s in twin_scenarios(other)] == [s.name for s in GENERIC_SCENARIOS]


def test_other_vendor_profile_passes_as_site_check_and_catches_faults():
    other = other_vendor()
    got = run_twin_test(other)
    assert got.ok and (got.passed, len(got.items)) == (12, 12)  # 핵심 값 4개 × 시나리오 3종
    assert {s["result"] for s in got.scenarios} == {"site_check"}  # 매뉴얼과의 일치는 확인 못 함
    broken = run_twin_test(inject(other, "word_swap"), twin_scenarios(other))  # 미터는 원본대로
    assert not broken.ok
    model = ProfileMeterModel(profile=other)
    assert model.read(3, 9000, 2) == 2  # 프로파일에 없는 칸은 잘못된 주소


def test_integer_and_64bit_points_compare_with_representable_truth():
    """16bit 정수 · 배율 1 전류(146.3 A → 146)와 64bit 전력량도 칸에 넣은 값 그대로 비교 — 정수 잘림은 실패가 아님."""
    other = other_vendor()
    for p in other["points"]:
        if p["pointId"] == "curr_avg":
            p["source"] |= {"type": "int16", "count": 1}
        if p["pointId"] == "energy_active_import":
            p["source"] |= {"type": "uint64", "count": 4, "wordOrder": "CDAB"}
            p["transform"]["expr"] = "raw * 0.01"
    got = run_twin_test(other)
    assert got.ok, got.for_agent()
    assert not run_twin_test(inject(other, "scale"), twin_scenarios(other)).ok
