package io.autobridge.api.control;

import io.autobridge.api.aws.DynamoJson;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.control.ControlTypes.AuditAction;
import io.autobridge.api.control.ControlTypes.AuditEntry;
import io.autobridge.api.control.ControlTypes.Blocked;
import io.autobridge.api.control.ControlTypes.Request;
import io.autobridge.api.control.ControlTypes.Status;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Repository;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.ConditionalCheckFailedException;
import software.amazon.awssdk.services.dynamodb.model.GetItemRequest;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import software.amazon.awssdk.services.dynamodb.model.ReturnValue;
import software.amazon.awssdk.services.dynamodb.model.UpdateItemRequest;
import tools.jackson.databind.JsonNode;

/**
 * autobridge_control_requests(backend 칸: status · decidedBy · readback · version) · audit(추가만) ·
 * blocked(읽기).
 */
@Repository
public class ControlRepository {
  /** 시각 키 — AI(store.ops.iso_us)와 같은 UTC 마이크로초라 글자순 = 시간순. */
  public static final DateTimeFormatter TS =
      DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSSSSS'Z'").withZone(ZoneOffset.UTC);

  private final DynamoDbClient db;
  private final DynamoJson items;
  private final String requests;
  private final String audit;
  private final String blocked;

  public ControlRepository(DynamoDbClient db, DynamoJson items, AutobridgeProperties properties) {
    this.db = db;
    this.items = items;
    this.requests = properties.table("control_requests");
    this.audit = properties.table("audit");
    this.blocked = properties.table("blocked");
  }

  /** 상태를 바꾸며 함께 쓸 칸. null이면 쓰지 않는다. */
  public record Changes(String decidedBy, JsonNode readback) {
    public static final Changes NONE = new Changes(null, null);

    public static Changes decidedBy(String actor) {
      return new Changes(actor, null);
    }

    public static Changes readback(JsonNode readback) {
      return new Changes(null, readback);
    }
  }

  public static String now() {
    return TS.format(Instant.now());
  }

  public Request get(String requestId) {
    var item =
        db.getItem(
                GetItemRequest.builder()
                    .tableName(requests)
                    .key(Map.of("requestId", AttributeValue.fromS(requestId)))
                    .consistentRead(true)
                    .build())
            .item();
    return item == null || item.isEmpty() ? null : items.read(item, Request.class);
  }

  /** GSI byDevice 최근 순. */
  public List<Request> byDevice(String deviceId, int limit) {
    var query =
        QueryRequest.builder()
            .tableName(requests)
            .indexName("byDevice")
            .keyConditionExpression("deviceId = :id")
            .expressionAttributeValues(Map.of(":id", AttributeValue.fromS(deviceId)))
            .scanIndexForward(false)
            .build();
    return db.queryPaginator(query).items().stream()
        .limit(limit)
        .map(item -> items.read(item, Request.class))
        .toList();
  }

  /** status = from 조건으로 to로 바꾸고 바뀐 항목을 돌려준다. 조건이 실패하면 null. */
  public Request transition(String requestId, Status from, Status to, Changes changes) {
    return transition(requestId, from, to, changes, null);
  }

  /** updatedAt이 있으면 그 값도 조건 — 같은 요청을 동시에 처리할 때 한쪽만 이어가게 한다. */
  public Request transition(
      String requestId, Status from, Status to, Changes changes, String updatedAt) {
    var names = new HashMap<String, String>(Map.of("#status", "status", "#version", "version"));
    var values = new HashMap<String, AttributeValue>();
    values.put(":from", AttributeValue.fromS(from.value()));
    values.put(":to", AttributeValue.fromS(to.value()));
    values.put(":now", AttributeValue.fromS(now()));
    values.put(":one", AttributeValue.fromN("1"));
    // version: 바뀔 때마다 +1 (AI가 만든 항목에는 없음 → 1로 보고 2부터)
    var update =
        new StringBuilder(
            "SET #status = :to, updatedAt = :now, #version = if_not_exists(#version, :one) + :one");
    if (updatedAt != null) values.put(":seen", AttributeValue.fromS(updatedAt));
    if (changes.decidedBy() != null) {
      values.put(":decidedBy", AttributeValue.fromS(changes.decidedBy()));
      update.append(", decidedBy = :decidedBy");
    }
    if (changes.readback() != null) {
      values.put(":readback", DynamoJson.attribute(changes.readback()));
      update.append(", readback = :readback");
    }
    try {
      return items.read(
          db.updateItem(
                  UpdateItemRequest.builder()
                      .tableName(requests)
                      .key(Map.of("requestId", AttributeValue.fromS(requestId)))
                      .updateExpression(update.toString())
                      .conditionExpression(
                          "#status = :from" + (updatedAt == null ? "" : " AND updatedAt = :seen"))
                      .expressionAttributeNames(names)
                      .expressionAttributeValues(values)
                      .returnValues(ReturnValue.ALL_NEW)
                      .build())
              .attributes(),
          Request.class);
    } catch (ConditionalCheckFailedException changed) {
      return null;
    }
  }

  /** 감사 기록 1줄 추가. sk = ts#seq 조건부 PutItem이라 덮어쓰지 않고, 같은 시각이면 seq를 올린다. */
  public void audit(String requestId, String actor, AuditAction action, String detail) {
    String ts = now();
    for (int seq = 1; ; seq++) {
      var entry =
          new AuditItem(requestId, ts + "#" + "%04d".formatted(seq), ts, actor, action, detail);
      try {
        db.putItem(
            PutItemRequest.builder()
                .tableName(audit)
                .item(items.item(entry))
                .conditionExpression("attribute_not_exists(sk)")
                .build());
        return;
      } catch (ConditionalCheckFailedException taken) {
        if (seq >= 99) throw taken;
      }
    }
  }

  private record AuditItem(
      String requestId, String sk, String ts, String actor, AuditAction action, String detail) {}

  /** 요청 하나의 감사 기록 (오래된 순). */
  public List<AuditEntry> audits(String requestId) {
    return db
        .queryPaginator(
            QueryRequest.builder()
                .tableName(audit)
                .keyConditionExpression("requestId = :id")
                .expressionAttributeValues(Map.of(":id", AttributeValue.fromS(requestId)))
                .build())
        .items()
        .stream()
        .map(item -> items.read(item, AuditEntry.class))
        .toList();
  }

  /** 사이트의 차단된 요청 (최근 순). */
  public List<Blocked> blocked(String site, int limit) {
    return db
        .query(
            QueryRequest.builder()
                .tableName(blocked)
                .keyConditionExpression("site = :site")
                .expressionAttributeValues(Map.of(":site", AttributeValue.fromS(site)))
                .scanIndexForward(false)
                .limit(limit)
                .build())
        .items()
        .stream()
        .map(item -> items.read(item, Blocked.class))
        .toList();
  }
}
