package io.autobridge.api.device;

import io.autobridge.api.aws.DynamoJson;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.config.AutobridgeProperties;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Repository;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.ConditionalCheckFailedException;
import software.amazon.awssdk.services.dynamodb.model.DeleteItemRequest;
import software.amazon.awssdk.services.dynamodb.model.GetItemRequest;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import software.amazon.awssdk.services.dynamodb.model.UpdateItemRequest;

/** autobridge_devices (설비) · autobridge_telemetry (계측, 읽기만). */
@Repository
public class DeviceRepository {
  private final DynamoDbClient db;
  private final DynamoJson items;
  private final String devices;
  private final String telemetry;

  public DeviceRepository(DynamoDbClient db, DynamoJson items, AutobridgeProperties properties) {
    this.db = db;
    this.items = items;
    this.devices = properties.table("devices");
    this.telemetry = properties.table("telemetry");
  }

  /** 시계열 한 점 [tsMs, 값]. */
  public record SeriesPoint(BigDecimal tsMs, BigDecimal value) {}

  public Optional<Device> find(String deviceId) {
    var item =
        db.getItem(GetItemRequest.builder().tableName(devices).key(key(deviceId)).build()).item();
    return item == null || item.isEmpty()
        ? Optional.empty()
        : Optional.of(items.read(item, Device.class));
  }

  /** 없으면 404. */
  public Device get(String deviceId) {
    return find(deviceId).orElseThrow(() -> ApiException.notFound("Device not found"));
  }

  /** 새 설비 (F4). 같은 ID가 있으면 409. */
  public void create(Device device) {
    try {
      db.putItem(
          PutItemRequest.builder()
              .tableName(devices)
              .item(items.item(device))
              .conditionExpression("attribute_not_exists(deviceId)")
              .build());
    } catch (ConditionalCheckFailedException exists) {
      throw ApiException.conflict("Device already exists");
    }
  }

  public void delete(String deviceId) {
    db.deleteItem(DeleteItemRequest.builder().tableName(devices).key(key(deviceId)).build());
  }

  /** B3 — 처음이면 조건부 PutItem, 이미 있으면 프로파일 칸만 UpdateItem (같은 승인을 다시 해도 설비 1개). */
  public void register(Device device) {
    try {
      create(device);
    } catch (ApiException existing) {
      db.updateItem(
          UpdateItemRequest.builder()
              .tableName(devices)
              .key(key(device.deviceId()))
              .updateExpression(
                  "SET profileId = :p, profileVersion = :v, vendor = :vendor, model = :model")
              .expressionAttributeValues(
                  Map.of(
                      ":p", items.attribute(device.profileId()),
                      ":v", items.attribute(device.profileVersion()),
                      ":vendor", items.attribute(device.vendor()),
                      ":model", items.attribute(device.model())))
              .build());
    }
  }

  /** C6 — 평면도 위 위치. 설비가 없으면 404. */
  public void setLocation(String deviceId, Device.Location location) {
    setField(deviceId, "location", location);
  }

  /** E7 — 경보 확인 (다시 확인하면 덮어씀). 설비가 없으면 404. */
  public void setAlarmAck(String deviceId, Device.AlarmAck ack) {
    setField(deviceId, "alarmAck", ack);
  }

  private void setField(String deviceId, String field, Object value) {
    try {
      db.updateItem(
          UpdateItemRequest.builder()
              .tableName(devices)
              .key(key(deviceId))
              .updateExpression("SET #f = :v")
              .conditionExpression("attribute_exists(deviceId)")
              .expressionAttributeNames(Map.of("#f", field))
              .expressionAttributeValues(Map.of(":v", items.attribute(value)))
              .build());
    } catch (ConditionalCheckFailedException missing) {
      throw ApiException.notFound("Device not found");
    }
  }

  /** C1 — GSI bySite의 설비 전부 (페이지를 모두 읽음). */
  public List<Device> bySite(String site) {
    var result = new ArrayList<Device>();
    db.queryPaginator(
            QueryRequest.builder()
                .tableName(devices)
                .indexName("bySite")
                .keyConditionExpression("#site = :site")
                .expressionAttributeNames(Map.of("#site", "site"))
                .expressionAttributeValues(Map.of(":site", AttributeValue.fromS(site)))
                .build())
        .items()
        .forEach(item -> result.add(items.read(item, Device.class)));
    return result;
  }

  /** C3 — fromMs 이후 telemetry의 [tsMs, 값] (오래된 순, 값이 없는 항목은 건너뜀). */
  public List<SeriesPoint> series(String deviceId, String attribute, long fromMs) {
    var result = new ArrayList<SeriesPoint>();
    db.queryPaginator(
            QueryRequest.builder()
                .tableName(telemetry)
                .keyConditionExpression("deviceId = :id AND tsMs >= :from")
                .expressionAttributeValues(
                    Map.of(
                        ":id", AttributeValue.fromS(deviceId),
                        ":from", AttributeValue.fromN(Long.toString(fromMs))))
                .projectionExpression("tsMs, #v")
                .expressionAttributeNames(Map.of("#v", attribute))
                .build())
        .items()
        .forEach(item -> {
          var value = item.get(attribute);
          if (value != null && value.n() != null)
            result.add(
                new SeriesPoint(new BigDecimal(item.get("tsMs").n()), new BigDecimal(value.n())));
        });
    return result;
  }

  /** 가장 최근 telemetry, 없으면 null. */
  public Telemetry latestTelemetryOrNull(String deviceId) {
    var latest =
        db.query(
                QueryRequest.builder()
                    .tableName(telemetry)
                    .keyConditionExpression("deviceId = :id")
                    .expressionAttributeValues(Map.of(":id", AttributeValue.fromS(deviceId)))
                    .scanIndexForward(false)
                    .limit(1)
                    .build())
            .items();
    return latest.isEmpty() ? null : items.read(latest.getFirst(), Telemetry.class);
  }

  private static Map<String, AttributeValue> key(String deviceId) {
    return Map.of("deviceId", AttributeValue.fromS(deviceId));
  }
}
