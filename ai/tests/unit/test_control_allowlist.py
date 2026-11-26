"""게이트웨이 허용 목록(control.allowed)이 backend AllowList와 같은 판정을 내는지 — 공용 사례 파일로 본다."""

import pytest

from autobridge_ai.control import COIL_ON, SUPPORTED_COILS, allowed


@pytest.fixture(scope="module")
def cases(load_contract) -> list[dict]:
    return load_contract("control-allowlist.cases.json")["cases"]


def test_shared_cases_match_backend_rule(cases):
    assert len(cases) >= 12, "공용 사례가 너무 적다"
    wrong = [c["name"] for c in cases if allowed(c["profile"], c["command"]) is not c["allowed"]]
    assert not wrong, f"backend와 판정이 다른 사례: {wrong}"


def test_only_max_demand_reset_is_supported():
    assert {1100} == SUPPORTED_COILS


@pytest.mark.parametrize(
    "command",
    [
        None,
        {
            "name": "MAX DEMAND W RESET",
            "register": None,
            "address": 1100,
            "fc": 5,
            "value": COIL_ON,
        },
        {
            "name": "MAX DEMAND W RESET",
            "register": 1101,
            "address": None,
            "fc": 5,
            "value": COIL_ON,
        },
    ],
)
def test_missing_command_fields_are_refused(cases, command):
    assert not allowed(cases[0]["profile"], command)


def test_missing_profile_is_refused(cases):
    assert not allowed(None, cases[0]["command"])
