package io.autobridge.api.registry;

import io.autobridge.api.aws.DynamoJson;
import io.autobridge.api.config.AutobridgeProperties;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Repository;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.GetItemRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import software.amazon.awssdk.services.dynamodb.model.ScanRequest;
import tools.jackson.databind.JsonNode;

/** autobridge_registry (프로파일 판, AI I4가 씀) · devices 수 · 마지막 정기 시험 읽기. */
@Repository
public class RegistryRepository {
  private final DynamoDbClient db;
  private final DynamoJson items;
  private final String registry;
  private final String devices;
  private final String regression;

  public RegistryRepository(DynamoDbClient db, DynamoJson items, AutobridgeProperties properties) {
    this.db = db;
    this.items = items;
    this.registry = properties.table("registry");
    this.devices = properties.table("devices");
    this.regression = properties.table("regression");
  }

  /**
   * 등록부 한 줄 (프로파일 한 판). s3Key가 비면 규칙 경로(profiles/{id}/v{n}/profile.json). memory는 AI가 정한 [{key,
   * value}].
   */
  public record Entry(
      String profileId,
      Integer version,
      String vendor,
      String model,
      String docVersion,
      String createdAt,
      String createdBy,
      String reason,
      Integer pointsCount,
      String s3Key,
      JsonNode memory) {}

  /** 정기 시험 한 줄 (RegressionRun). */
  public record RegressionRun(String ts, Number passRate) {}

  /** 프로파일의 판들 (최신 판부터, 최대 100). */
  public List<Entry> versions(String profileId) {
    return db
        .query(
            QueryRequest.builder()
                .tableName(registry)
                .keyConditionExpression("profileId = :id")
                .expressionAttributeValues(Map.of(":id", AttributeValue.fromS(profileId)))
                .scanIndexForward(false)
                .limit(100)
                .build())
        .items()
        .stream()
        .map(item -> items.read(item, Entry.class))
        .toList();
  }

  /** 프로파일 한 판. 없으면 null. */
  public Entry version(String profileId, int version) {
    var item =
        db.getItem(
                GetItemRequest.builder()
                    .tableName(registry)
                    .key(
                        Map.of(
                            "profileId", AttributeValue.fromS(profileId),
                            "version", AttributeValue.fromN(Integer.toString(version))))
                    .build())
            .item();
    return item == null || item.isEmpty() ? null : items.read(item, Entry.class);
  }

  /** 등록부 전체 (GSI가 없어 Scan, 모든 페이지). */
  public List<Entry> all() {
    var result = new ArrayList<Entry>();
    db.scanPaginator(ScanRequest.builder().tableName(registry).build())
        .items()
        .forEach(item -> result.add(items.read(item, Entry.class)));
    return result;
  }

  /** profileId별 설비 수 (devices Scan, profileId 칸만). */
  public Map<String, Integer> deviceCounts() {
    var counts = new HashMap<String, Integer>();
    db.scanPaginator(
            ScanRequest.builder().tableName(devices).projectionExpression("profileId").build())
        .items()
        .forEach(item -> {
          var id = item.get("profileId");
          if (id != null && id.s() != null) counts.merge(id.s(), 1, Integer::sum);
        });
    return counts;
  }

  /** site의 마지막 정기 시험. 없으면 null. */
  public RegressionRun latestRegression(String site) {
    var found =
        db.query(
                QueryRequest.builder()
                    .tableName(regression)
                    .keyConditionExpression("#site = :site")
                    .expressionAttributeNames(Map.of("#site", "site"))
                    .expressionAttributeValues(Map.of(":site", AttributeValue.fromS(site)))
                    .scanIndexForward(false)
                    .limit(1)
                    .build())
            .items();
    return found.isEmpty() ? null : items.read(found.getFirst(), RegressionRun.class);
  }
}
