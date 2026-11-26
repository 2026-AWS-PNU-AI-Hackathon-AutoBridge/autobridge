package io.autobridge.api.diagnosis;

import io.autobridge.api.aws.DynamoJson;
import io.autobridge.api.config.AutobridgeProperties;
import java.util.Map;
import org.springframework.stereotype.Repository;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;

/** autobridge_diagnoses (AI가 쓰고 backend는 읽기만). */
@Repository
public class DiagnosisRepository {
  private final DynamoDbClient db;
  private final DynamoJson items;
  private final String table;

  public DiagnosisRepository(DynamoDbClient db, DynamoJson items, AutobridgeProperties properties) {
    this.db = db;
    this.items = items;
    this.table = properties.table("diagnoses");
  }

  /** 설비의 가장 최근 진단 리포트. 없으면 null. */
  public DiagnosisReport latest(String deviceId) {
    var found =
        db.query(
                QueryRequest.builder()
                    .tableName(table)
                    .keyConditionExpression("deviceId = :id")
                    .expressionAttributeValues(Map.of(":id", AttributeValue.fromS(deviceId)))
                    .scanIndexForward(false)
                    .limit(1)
                    .build())
            .items();
    return found.isEmpty() ? null : items.read(found.getFirst(), DiagnosisReport.class);
  }
}
