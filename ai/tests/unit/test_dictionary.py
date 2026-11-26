"""표준 포인트 사전 — Haystack 태그 · BACnet 단위 번호 · 단위 변환."""

import pytest
import yaml
from pydantic import ValidationError

from autobridge_ai.core.dictionary import DICTIONARY_PATH, get_dictionary, load_dictionary


def test_core_points_and_units():
    d = get_dictionary()
    for pid in (
        "volt_avg",
        "curr_avg",
        "power_active_total",
        "energy_active_import",
        "pf_total",
        "freq",
    ):
        assert pid in d.points
    assert set(d.required) <= set(d.points)
    assert (d.units["kWh"].bacnet, d.units["kWh"].number) == ("kilowatt-hours", 19)
    assert (d.units["V"].number, d.units["kW"].number, d.units["Hz"].number) == (5, 48, 27)
    assert d.conversions["W"].to == "kW" and d.conversions["Wh"].factor == 0.001
    assert d.points["volt_ab"].values == {"lineVolt": "L1-L2"}
    assert d.bacnet_units("A") == "amperes" and d.bacnet_units("회") is None


@pytest.mark.parametrize(
    "breakage",
    [
        lambda r: r["points"]["volt_avg"].update(unit="mV"),  # 단위표에 없음
        lambda r: r["points"]["freq"].update(tags=["ac", "freq"]),  # sensor · point 없음
        lambda r: r["conversions"]["W"].update(to="MW"),
        lambda r: r["required"].append("volt_rms"),
        lambda r: r["points"]["freq"].update(guess="AI가 지은 칸"),  # 모르는 칸 거절
        lambda r: r["points"]["freq"].update(match=[["spike"]]),  # match의 말이 qualifiers에 없음
    ],
)
def test_broken_dictionary_is_rejected(tmp_path, breakage):
    raw = yaml.safe_load(DICTIONARY_PATH.read_text(encoding="utf-8"))
    breakage(raw)
    path = tmp_path / "dictionary.yaml"
    path.write_text(yaml.safe_dump(raw, allow_unicode=True), encoding="utf-8")
    with pytest.raises(ValidationError):
        load_dictionary(path)
