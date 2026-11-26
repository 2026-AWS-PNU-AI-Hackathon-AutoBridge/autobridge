"""제어 제안 알림 (계약 v1.7 E5 approval) — 운영 Agent가 승인 대기 제어를 만들면 1건, 막힌 제안은 없음."""

from botocore.exceptions import ClientError

from autobridge_ai.agents.tools.ops_tools import OpsSession
from autobridge_ai.store import notify


def notifications(store) -> list[dict]:
    return store._table("notifications").scan()["Items"]


def test_proposal_writes_one_approval_notification(ops):
    ops.store._table("devices").put_item(Item={"deviceId": ops.device, "name": "PM-1F-01"})
    s = OpsSession(ops.device, ops.profile, ops.store, clock=lambda: ops.now)
    out = s.propose_control("max_demand_w_reset", "월 점검", "최대 수요전력만 0", "low")
    assert out["ok"]
    [n] = notifications(ops.store)
    assert n["type"] == "approval" and n["deviceId"] == ops.device and n["jobId"] is None
    assert n["title"] == "PM-1F-01 · 제어 제안: MAX DEMAND W RESET" and n["body"] == "월 점검"
    assert n["linkScreen"] == "control" and n["site"] == ops.store.settings.site
    assert n["sk"] == f"{n['ts']}#{n['notificationId']}" and n["notificationId"].startswith("ntf_")
    assert int(n["ttl"]) == int(ops.now.timestamp()) + 7 * 86400
    # 막힌 제안(허용 목록 밖) · 두 번째 제안은 알림 없음
    assert not s.propose_control("wh_reset", "x", "x", "high")["ok"]
    assert not s.propose_control("max_demand_w_reset", "다시", "-", "low")["ok"]
    assert len(notifications(ops.store)) == 1


def test_notification_failure_keeps_the_proposal(ops, monkeypatch):
    original = ops.store.create

    def create(name, item, **kw):
        if name == "notifications":
            raise ClientError({"Error": {"Code": "ResourceNotFoundException"}}, "PutItem")
        return original(name, item, **kw)

    monkeypatch.setattr(ops.store, "create", create)
    s = OpsSession(ops.device, ops.profile, ops.store, clock=lambda: ops.now)
    assert s.propose_control("max_demand_w_reset", "월 점검", "-", "low")["ok"]
    assert notifications(ops.store) == []
    assert len(ops.store._table("control_requests").scan()["Items"]) == 1


def test_device_name_falls_back_to_id(ops):
    # devices 표에 설비가 없으면 설비 ID로
    item = notify.notify_proposal(ops.store, "dev_9", "명령", "이유", ops.now)
    assert item["title"] == "dev_9 · 제어 제안: 명령" and item["type"] == "approval"
