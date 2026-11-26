"""/health가 알리는 계약 버전(CONTRACT_VERSION)이 계약 파일의 판(openapi info.version)과 같은지 — 계약이 바뀌면 알려 줌."""

import pytest

from autobridge_ai import CONTRACT_VERSION

pytestmark = pytest.mark.contract


@pytest.mark.parametrize("name", ["openapi.internal.json", "openapi.public.json"])
def test_contract_version_matches_openapi(load_contract, name):
    assert load_contract(name)["info"]["version"] == CONTRACT_VERSION
