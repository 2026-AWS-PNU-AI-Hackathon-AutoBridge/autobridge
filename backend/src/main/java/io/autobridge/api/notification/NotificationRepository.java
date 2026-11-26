package io.autobridge.api.notification;

import io.autobridge.api.aws.DynamoJson;
import io.autobridge.api.config.AutobridgeProperties;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Repository;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;

/** autobridge_notifications (site · sk = ts#notificationId, TTL 7일). */
@Repository
public class NotificationRepository {
  /** ai store.ops TTL["notifications"]와 같다. */
  static final Duration KEEP = Duration.ofDays(7);

  static final int RECENT = 50;
  private final DynamoDbClient db;
  private final DynamoJson items;
  private final String table;

  public NotificationRepository(
      DynamoDbClient db, DynamoJson items, AutobridgeProperties properties) {
    this.db = db;
    this.items = items;
    this.table = properties.table("notifications");
  }

  /** 테이블 항목 = 알림 칸 + 키(site · sk) · ttl. */
  record Item(
      String site,
      String sk,
      String notificationId,
      String ts,
      Notification.Type type,
      String deviceId,
      String jobId,
      String title,
      String body,
      String linkScreen,
      long ttl) {}

  public void put(String site, Notification notification) {
    var item =
        new Item(
            site,
            notification.ts() + "#" + notification.notificationId(),
            notification.notificationId(),
            notification.ts(),
            notification.type(),
            notification.deviceId(),
            notification.jobId(),
            notification.title(),
            notification.body(),
            notification.linkScreen(),
            Instant.now().plus(KEEP).getEpochSecond());
    db.putItem(PutItemRequest.builder().tableName(table).item(items.item(item)).build());
  }

  /** 사이트의 최근 알림 50개 (최근 순). */
  public List<Notification> recent(String site) {
    return db
        .query(
            QueryRequest.builder()
                .tableName(table)
                .keyConditionExpression("site = :site")
                .expressionAttributeValues(Map.of(":site", AttributeValue.fromS(site)))
                .scanIndexForward(false)
                .limit(RECENT)
                .build())
        .items()
        .stream()
        .map(item -> items.read(item, Notification.class))
        .toList();
  }
}
