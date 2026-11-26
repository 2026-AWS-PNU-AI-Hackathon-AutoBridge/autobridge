"""제조사 · 모델 이름 정규화 (core/names) — 표시 이름 · 비교 키."""

import pytest

from autobridge_ai.core.names import display_model, display_vendor, name_key, same_device


@pytest.mark.parametrize(
    "raw", ["LSELECTRIC", "LS ELECTRIC", "ls electric", "LS-Electric", " LS  ELECTRIC "]
)
def test_vendor_spellings_share_key_and_display(raw):
    assert name_key(raw) == "lselectric"
    assert display_vendor(raw) == "LS ELECTRIC"


def test_unknown_vendor_keeps_its_spelling_with_tidy_spaces():
    assert display_vendor("  Acme   Power ") == "Acme Power"
    assert display_vendor("한국 전력기기") == "한국 전력기기"
    assert name_key("한국 전력기기") == "한국전력기기"  # 한글도 글자로 남김
    assert display_vendor(None) == display_vendor("") == ""


def test_known_vendors_and_models():
    assert display_vendor("schneiderelectric") == "Schneider Electric"
    assert display_vendor("CARLO GAVAZZI") == "Carlo Gavazzi"
    assert display_model(" GIMAC1000 ") == "GIMAC1000"
    assert display_model("Accura  2300[S]") == "Accura 2300[S]"


def test_same_device_ignores_space_case_and_symbols():
    assert same_device("LSELECTRIC", "GIMAC1000", "LS ELECTRIC", "gimac-1000")
    assert not same_device("LS ELECTRIC", "GIMAC1000", "LS ELECTRIC", "GIMAC2000")
    assert not same_device("LS ELECTRIC", "GIMAC1000", "", "GIMAC1000")
