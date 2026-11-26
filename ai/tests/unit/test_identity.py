"""매뉴얼에서 제조사 · 모델 읽기 (core/identity) — 코드 규칙 · AI(근거 확인) · 프로파일 device 채우기."""

from autobridge_ai.core.identity import (
    Identity,
    identify_by_code,
    identify_device,
    identify_with_ai,
)
from autobridge_ai.pipeline.draft import profile_device

GIMAC_P6 = "\n".join(
    [
        "주소 ADDRESS BYTE 이름 RANGE UNIT FORMAT 속성 초기값 비고",
        '40001 0 32 제조사 명 - - STRING R "LSELECTRIC"',
        '40017 16 32 Modbus Map Identifier - - STRING R "GIMAC1000"',
        '40038 37 32 Product Name - - STRING R "GIMAC1000"',
    ]
)


def test_code_reads_identification_rows_with_page():
    got = identify_by_code({1: "30001 0 4 평균 전압 V", 6: GIMAC_P6})
    # 문서의 "LSELECTRIC"은 표시 이름 "LS ELECTRIC"으로 (core/names), 근거 원문은 그대로
    assert (got.vendor, got.model, got.page, got.method) == ("LS ELECTRIC", "GIMAC1000", 6, "code")
    assert '"LSELECTRIC"' in got.text and "제조사 명" in got.text and "6쪽" in got.site_check()
    assert identify_by_code({1: '제조사 명 "ACME"'}) is None  # 모델이 같은 쪽에 없음


def _answer(body):
    return lambda kw: body


def test_ai_answer_must_be_in_the_page(fake_bedrock):
    pages = {1: "PM5300 Power Meter\nSchneider Electric user manual", 2: "Register list"}
    ok = {
        "found": True,
        "vendor": "Schneider Electric",
        "model": "PM5300",
        "page": 1,
        "quote": "PM5300 Power Meter",
    }
    got = identify_with_ai(pages, client=fake_bedrock(_answer(ok)))
    assert (got.vendor, got.model, got.page, got.method) == (
        "Schneider Electric",
        "PM5300",
        1,
        "ai",
    )
    made_up = ok | {"model": "PM9999"}  # 문서에 없는 모델 → 받지 않음
    assert identify_with_ai(pages, client=fake_bedrock(_answer(made_up))) is None
    wrong_page = ok | {"page": 2}
    assert identify_with_ai(pages, client=fake_bedrock(_answer(wrong_page))) is None
    none = ok | {"found": False}
    assert identify_with_ai(pages, client=fake_bedrock(_answer(none))) is None


def test_code_first_then_ai(fake_bedrock):
    bedrock = fake_bedrock(_answer({}))
    assert identify_device({6: GIMAC_P6}, client=bedrock).method == "code"
    assert bedrock.calls == []  # 코드가 찾으면 AI를 부르지 않음
    assert identify_device({1: "  "}, client=bedrock) is None and bedrock.calls == []


def test_profile_device_uses_manual_only_when_request_is_blank():
    found = Identity("LSELECTRIC", "GIMAC1000", 6, '제조사 명 "LSELECTRIC"', "code").__dict__
    device, checks = profile_device({"device": {"vendor": None, "model": ""}}, {"identity": found})
    assert (device.vendor, device.model) == ("LS ELECTRIC", "GIMAC1000") and "6쪽" in checks[0]
    asked = {"device": {"vendor": "LS ELECTRIC", "model": "GIMAC1000"}}
    device, checks = profile_device(asked, {"identity": found})
    assert (device.vendor, checks) == ("LS ELECTRIC", [])  # 사용자가 준 값이 먼저
    typed = {"device": {"vendor": " ls-electric ", "model": " GIMAC1000 "}}
    device, _ = profile_device(typed, {})
    assert (device.vendor, device.model) == ("LS ELECTRIC", "GIMAC1000")  # 입력도 같은 표시 이름
    device, checks = profile_device({"device": {}}, {})
    assert (device.vendor, device.model, checks) == ("", "", [])
