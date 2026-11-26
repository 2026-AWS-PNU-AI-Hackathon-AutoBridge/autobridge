package io.autobridge.api.control;

import io.autobridge.api.control.ControlTypes.AuditAction;
import io.autobridge.api.control.ControlTypes.AuditEntry;
import io.autobridge.api.control.ControlTypes.Blocked;
import io.autobridge.api.control.ControlTypes.Request;
import io.autobridge.api.control.ControlTypes.Status;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.mockito.Mockito;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;

/** 메모리 control_requests · audit · blocked. 조건(status = from, updatedAt)은 실제 저장소와 같게 검사한다. */
class FakeControlRepository extends ControlRepository {
  final Map<String, Request> requests = new LinkedHashMap<>();
  final Map<String, List<AuditEntry>> audit = new LinkedHashMap<>();
  final List<Blocked> blocked = new ArrayList<>();

  FakeControlRepository() {
    super(Mockito.mock(DynamoDbClient.class), TestJson.ITEMS, TestProps.props());
  }

  /** AI(운영 Agent)가 만든 pending 제안. */
  static Request proposal(String requestId, String deviceId, String createdAt) {
    return TestJson.read(
        """
        {"requestId": "%s", "deviceId": "%s", "reason": "월 점검 후 최대 수요전력 초기화",
         "command": {"name": "MAX DEMAND W RESET", "register": 1101, "address": 1100, "fc": 5,
                     "value": 65280},
         "evidence": {"page": 1, "row": 16, "text": "1101 1100 2 MAX DEMAND W RESET"},
         "impact": "최대 수요전력 기록만 0", "risk": "low", "status": "pending",
         "proposedBy": "ops-agent", "decidedBy": null, "readback": null,
         "createdAt": "%s", "updatedAt": "%s"}
        """
            .formatted(requestId, deviceId, createdAt, createdAt),
        Request.class);
  }

  static Request with(Request item, Status status, String updatedAt) {
    return new Request(
        item.requestId(),
        item.deviceId(),
        item.command(),
        item.reason(),
        item.evidence(),
        item.impact(),
        item.risk(),
        status,
        item.proposedBy(),
        item.decidedBy(),
        item.readback(),
        item.createdAt(),
        updatedAt,
        item.version());
  }

  /** 제안 + proposed 감사 기록 (AI가 남기는 것과 같음). */
  void add(Request item) {
    requests.put(item.requestId(), item);
    audit
        .computeIfAbsent(item.requestId(), id -> new ArrayList<>())
        .add(new AuditEntry(now(), "ops-agent", "proposed", null));
  }

  List<String> actions(String requestId) {
    return audit.getOrDefault(requestId, List.of()).stream().map(AuditEntry::action).toList();
  }

  @Override
  public synchronized Request get(String requestId) {
    return requests.get(requestId);
  }

  @Override
  public synchronized Request transition(
      String requestId, Status from, Status to, Changes changes, String updatedAt) {
    var item = requests.get(requestId);
    if (item == null || item.status() != from) return null;
    if (updatedAt != null && !updatedAt.equals(item.updatedAt())) return null;
    var next =
        new Request(
            item.requestId(),
            item.deviceId(),
            item.command(),
            item.reason(),
            item.evidence(),
            item.impact(),
            item.risk(),
            to,
            item.proposedBy(),
            changes.decidedBy() != null ? changes.decidedBy() : item.decidedBy(),
            changes.readback() != null ? changes.readback() : item.readback(),
            item.createdAt(),
            now(),
            (item.version() == null ? 1 : item.version()) + 1);
    requests.put(requestId, next);
    return next;
  }

  @Override
  public synchronized void audit(
      String requestId, String actor, AuditAction action, String detail) {
    audit
        .computeIfAbsent(requestId, id -> new ArrayList<>())
        .add(new AuditEntry(now(), actor, action.value(), detail));
  }

  @Override
  public synchronized List<AuditEntry> audits(String requestId) {
    return List.copyOf(audit.getOrDefault(requestId, List.of()));
  }

  @Override
  public synchronized List<Request> byDevice(String deviceId, int limit) {
    return requests.values().stream()
        .filter(item -> deviceId.equals(item.deviceId()))
        .limit(limit)
        .toList();
  }

  @Override
  public List<Blocked> blocked(String site, int limit) {
    return blocked.stream().limit(limit).toList();
  }
}
