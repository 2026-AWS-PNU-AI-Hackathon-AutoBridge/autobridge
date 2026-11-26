"""운영 Agent 도구 — 최근 값 · 경보 비트 · 분석 · 제어 제안(허용 · 차단 목록) · 진단 검사 (moto)."""

import pytest
from boto3.dynamodb.conditions import Key

from autobridge_ai.agents.tools.ops_tools import (
    BLOCKED,
    MAX_ANALYSES,
    NOT_ALLOWED,
    OpsSession,
    interpreter_output,
)


@pytest.fixture
def session(ops):
    def make(**kw):
        return OpsSession(ops.device, ops.profile, ops.store, clock=lambda: ops.now, **kw)

    return make


def items(store, name):
    return store._table(name).scan()["Items"]


def test_live_values_and_status_flags(ops, session):
    ops.put_telemetry([0.96, 0.9, 0.82])
    s = session()
    out = s.read_live_values(30)
    assert out["count"] == 3 and out["latest"]["pf"] == 0.82
    flags = s.decode_status_flags()
    assert [(d["register"], d["bit"], d["key"]) for d in flags["on"]] == [(30527, 3, "pf")]
    assert flags["on"][0]["evidence"] == {
        "page": 8,
        "row": None,
        "text": "1) Bit 3 : 역률 이상 (0 : 정상, 1 : 이상)",
    }
    assert session().decode_status_flags() == {"alarms": {"pf": True, "freq": False, "thd": False},
                                               "on": flags["on"]}  # fmt: skip


def test_no_values_and_no_interpreter(session):
    s = session()
    assert s.decode_status_flags() == {"error": "최근 값이 없습니다"}
    assert "error" in s.run_analysis("print(1)")


def test_run_analysis_uploads_series_chart_and_limit(ops, session):
    ops.put_telemetry([0.96, 0.82])
    fake = ops.Interpreter()
    s = session(interpreter=fake)
    out = s.run_analysis("print('x')", chart=True)
    assert out["stdout"] == "pf 0.96 -> 0.82" and out["exitCode"] == 0
    assert fake.uploads[0][0] == "telemetry.json" and '"pf": 0.82' in fake.uploads[0][1]
    assert out["chartKey"] == f"diagnoses/{ops.device}/2026-11-21T05:30:00Z.png"
    body = ops.store.s3.get_object(Bucket=ops.store.settings.bucket, Key=out["chartKey"])["Body"]
    assert body.read() == b"\x89PNG"
    for _ in range(MAX_ANALYSES - 1):
        s.run_analysis("print(1)")
    assert "error" in s.run_analysis("print(1)") and len(fake.codes) == MAX_ANALYSES


def test_interpreter_output_text_and_error():
    stream = {"stream": [{"result": {"content": [{"type": "text", "text": "a"}], "isError": True}}]}
    assert interpreter_output(stream) == {"stdout": "a", "stderr": "", "exitCode": 1}


def test_propose_control_creates_one_pending_request(ops, session):
    s = session()
    out = s.propose_control("max_demand_w_reset", "월 점검", "최대 수요전력만 0", "low")
    assert out["ok"] and out["status"] == "pending"
    [item] = items(ops.store, "control_requests")
    assert item["requestId"] == out["requestId"] and item["status"] == "pending"
    assert item["command"] == {"name": "MAX DEMAND W RESET", "register": 1101, "address": 1100,
                               "fc": 5, "value": 65280}  # fmt: skip
    assert item["evidence"]["page"] == 1 and "W" in item["evidence"]["text"]
    assert item["proposedBy"] == "ops-agent" and item["decidedBy"] is None
    [audit] = items(ops.store, "audit")
    assert (audit["requestId"], audit["action"], audit["actor"]) == (
        out["requestId"],
        "proposed",
        "ops-agent",
    )
    assert not s.propose_control("max_demand_w_reset", "r", "i", "none")["ok"]  # risk 3종만
    again = s.propose_control("max_demand_w_reset", "다시", "-", "low")
    assert not again["ok"] and len(items(ops.store, "control_requests")) == 1


@pytest.mark.parametrize(
    ("point_id", "reason"),
    [
        ("wh_reset", BLOCKED),
        ("energy_clear", BLOCKED),
        ("volt_avg", NOT_ALLOWED),
        ("nope", NOT_ALLOWED),
    ],
)
def test_propose_control_rejects_and_records_blocked(ops, session, point_id, reason):
    out = session().propose_control(point_id, "요청", "-", "high")
    assert out == {"ok": False, "rejected": reason, "command": out["command"]}
    assert items(ops.store, "control_requests") == []
    [b] = items(ops.store, "blocked")
    assert (b["site"], b["reason"], b["requestedAt"]) == (
        "main",
        reason,
        "2026-11-21T05:30:00.000000Z",
    )
    assert b["ttl"] == int(ops.now.timestamp()) + 7 * 86400
    [audit] = items(ops.store, "audit")
    assert audit["action"] == "blocked"


def test_same_second_rejections_all_recorded(ops, session):
    """같은 사이트 · 같은 초에 거절된 두 요청이 차단 목록과 감사 기록에 모두 남음 (requestedAt 마이크로초)."""
    s = session()
    for point_id in ("wh_reset", "volt_avg"):
        assert not s.propose_control(point_id, "r", "i", "low")["ok"]
    blocked = sorted(b["requestedAt"] for b in items(ops.store, "blocked"))
    assert blocked == ["2026-11-21T05:30:00.000000Z", "2026-11-21T05:30:00.000001Z"]
    assert sorted(a["ts"] for a in items(ops.store, "audit")) == blocked


def test_report_diagnosis_checks_evidence_and_numbers(ops, session):
    ops.put_telemetry([0.96, 0.82])
    s = session(interpreter=ops.Interpreter())
    s.decode_status_flags()
    ev = [{"page": 8, "row": None, "text": "1) Bit 3 : 역률 이상 (0 : 정상, 1 : 이상)"}]
    assert not s.report_diagnosis("역률 경보", [])["ok"]
    assert not s.report_diagnosis("역률 경보", [{"page": 8, "row": None, "text": "지어낸 근거"}])["ok"]  # fmt: skip
    # 최근 값(0.82)에 있어도, 실패한 분석 출력에 있어도 계산하지 않은 수치는 거절
    s.interpreter.exit_code = 1
    s.run_analysis("print(1)")
    made_up = s.report_diagnosis("역률이 0.96에서 0.82로 떨어졌습니다 (8쪽).", ev)
    assert made_up["numbers"] == ["0.96", "0.82"]
    s.interpreter.exit_code = 0
    s.run_analysis("print(1)")
    assert s.report_diagnosis("역률이 0.71입니다.", ev)["numbers"] == ["0.71"]
    # 제안 전에는 명령 칸 번호도 계산하지 않은 수치
    assert s.report_diagnosis("1101번 초기화를 제안합니다.", ev)["numbers"] == ["1101"]
    s.propose_control("max_demand_w_reset", "r", "i", "low")
    # 제안한 명령의 register · address · 근거 쪽(1) · 줄(16), 요청 ID(cr_…)는 식별자라 허용
    out = s.report_diagnosis(
        "역률이 0.96에서 0.82로 떨어졌고 30527번 3번 비트가 켜졌습니다. "
        f"1101번(주소 1100, 1쪽 16줄) 초기화를 {s.request_id}로 제안했습니다.",
        ev,
    )
    assert out["ok"]
    [d] = ops.store._table("diagnoses").query(
        KeyConditionExpression=Key("deviceId").eq(ops.device)
    )["Items"]
    assert d["alarms"] == {"pf": True, "freq": False, "thd": False} and d["chartUrl"] is None
    assert d["suggestedRequestId"] == s.request_id and d["evidence"] == ev


def test_report_diagnosis_checks_causes_and_recommendations(ops, session):
    """v1.6: 원인 · 권고도 형식 · 숫자 규칙(finding과 같음)을 검사, 틀리면 저장하지 않음."""
    ops.put_telemetry([0.82])
    s = session()
    s.decode_status_flags()
    ev = [{"page": 8, "row": None, "text": "1) Bit 3 : 역률 이상 (0 : 정상, 1 : 이상)"}]
    assert s.report_diagnosis("역률 경보", ev, ["역률이 0.5입니다"])["numbers"] == ["0.5"]
    bad_rec = [{"action": "점검", "reason": "30분 넘게 낮음"}]
    assert s.report_diagnosis("역률 경보", ev, [], bad_rec)["numbers"] == ["30"]
    for bad in ([{"action": "점검"}], [{"action": "a", "reason": "b", "control": "yes"}], ["x"]):
        assert s.report_diagnosis("역률 경보", ev, None, bad)["rejected"].startswith(
            "recommendations"
        )
    assert s.report_diagnosis("역률 경보", ev, [""])["rejected"].startswith("causes")
    assert items(ops.store, "diagnoses") == []
    # 30527번 3번 비트 같은 식별자는 허용, control=true인데 제안이 없으면 controlRequestId null
    recs = [{"action": "콘덴서 점검", "reason": "30527번 3번 비트", "control": True}]
    assert s.report_diagnosis("역률 경보", ev, ["콘덴서 고장"], recs)["ok"]
    [d] = items(ops.store, "diagnoses")
    assert d["causes"] == ["콘덴서 고장"]
    assert d["recommendations"] == [{"action": "콘덴서 점검", "reason": "30527번 3번 비트", "controlRequestId": None}]  # fmt: skip


def test_report_diagnosis_accepts_manual_page_and_profile_evidence(ops, session):
    ops.store.s3.put_object(Bucket=ops.store.settings.bucket, Key="pages/doc_1/p13.txt",
                            Body="Status Flag\nbit3 역률 이상 (PF < 0.9)".encode())  # fmt: skip
    s = session(doc_key="doc_1")
    assert s.read_manual_page(13).startswith('<document page="13">')
    assert s.read_manual_page(99) == "99쪽 글자가 없습니다."
    assert s.lookup_profile("nope") == {"error": "nope 포인트가 없습니다"}
    assert s.lookup_profile("volt_avg")["pointId"] == "volt_avg"
    assert any(r["access"] == "write" for r in s.lookup_profile()["points"])
    listed = {
        r["pointId"] for r in s.lookup_profile()["points"]
    }  # 미분류 읽기 포인트는 목록에서 뺌
    hidden = [p["pointId"] for p in s.profile["points"] if p["kind"] == "unclassified" and p["access"] == "read"]  # fmt: skip
    assert hidden and not listed & set(hidden) and s.lookup_profile()["hiddenUnclassifiedRead"] == len(hidden)  # fmt: skip
    assert s.lookup_profile(hidden[0])["pointId"] == hidden[0]  # ID로는 찾음
    ev = [{"page": 13, "row": None, "text": "bit3 역률 이상 (PF < 0.9)"},
          {"page": 1, "row": 31, "text": "역률 -1.000 ~ 1.000"}]  # fmt: skip
    assert s.report_diagnosis("역률 경보가 켜졌습니다.", ev)["ok"]


def test_identifier_numbers_allowed_only_in_identifier_form(ops, session):
    """비트 · 칸 · 쪽 번호 예외는 식별자 표현('3번 비트' · '30527번' · '8쪽')에만 — 같은 숫자를 측정값으로 쓰면
    성공한 run_analysis 결과에 있어야 함."""
    s = session(interpreter=ops.Interpreter(stdout="mean 0.9"))
    ev = [{"page": 8, "row": None, "text": "1) Bit 3 : 역률 이상 (0 : 정상, 1 : 이상)"}]
    assert s.report_diagnosis("역률이 3 아래로 8분 동안 떨어졌습니다.", ev)["numbers"] == ["3", "8"]
    assert s.report_diagnosis("전압이 30527 V입니다.", ev)["numbers"] == ["30527"]
    assert s.report_diagnosis("12번 칸이 이상합니다.", ev)["numbers"] == [
        "12"
    ]  # 식별자 모양이어도 모르는 번호
    s.run_analysis("print('mean 0.9')")
    assert s.report_diagnosis("30527번 3번 비트(8쪽)가 켜졌고 평균 역률은 0.9입니다.", ev)["ok"]


def test_long_manual_page_sends_only_related_rows(ops, session):
    """실제 매뉴얼 쪽(긴 쪽)은 프로파일 표준 · 쓰기 포인트 행 · 30527번 행 · 설명 줄 · find 줄만 — 토큰 상한 안.
    근거 검사는 전체 원문으로 해서, 보내지 않은 줄을 근거로 써도 원문에 있으면 받음."""
    other = [f"{30101 + 2 * i} {100 + 2 * i} 4 고조파 {i}차 0 ~ 100 % F004 R O" for i in range(60)]
    rows = ["REGISTER ADDRESS BYTE REGISTER NAME", "30001 0 4 평균 전압 0 ~ 999.9k V F004 R O",
            "30527 526 2 Status Flag - - F225 R X", *other]  # fmt: skip
    ops.store.s3.put_object(Bucket=ops.store.settings.bucket, Key="pages/doc_1/p2.txt",
                            Body="\n".join(rows).encode())  # fmt: skip
    s = session(doc_key="doc_1")
    got = s.read_manual_page(2)
    assert got.startswith('<document page="2" lines="3/63">')
    assert "30527 526 2 Status Flag" in got and "평균 전압" in got and "고조파 7차" not in got
    assert "고조파 7차" in s.read_manual_page(2, find="고조파 7차")
    s.decode_status_flags()
    ev = [{"page": 2, "row": 3, "text": "30115 114 4 고조파 7차 0 ~ 100 % F004 R O"}]
    assert s.report_diagnosis("이상 없음", ev)["ok"]  # 근거 검사는 보내지 않은 줄까지 전체 원문에서


def test_report_diagnosis_rejects_short_fragment_evidence(ops, session):
    """ "1" · "V" 같은 조각은 어느 쪽에나 있어 근거가 되지 못함 — 줄 원문(공백 차이만 무시)이어야 함."""
    s = session()
    s.read_live_values()
    for text in ("1", "V", "역률"):
        out = s.report_diagnosis("역률 경보입니다.", [{"page": 8, "row": None, "text": text}])
        assert out["ok"] is False and out["rejected"] == "원문에 없는 근거", text
    spaced = "1)  Bit 3 :  역률 이상 (0 : 정상, 1 : 이상)"
    assert s.report_diagnosis("역률 경보입니다.", [{"page": 8, "row": None, "text": spaced}])["ok"]


def test_unknown_point_name_is_truncated_in_blocked_record(ops, session):
    s = session()
    out = s.propose_control("x" * 5000, "r", "i", "low")
    assert out["ok"] is False
    [blocked] = items(ops.store, "blocked")
    assert len(blocked["command"]) == 200
