package io.autobridge.api.testrun;

import io.autobridge.api.aws.DynamoJson;
import io.autobridge.api.config.AutobridgeProperties;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Repository;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import tools.jackson.databind.JsonNode;

/**
 * autobridge_tests · autobridge_regression 읽기. 두 테이블 모두 AI가 쓰고 backend는 읽기만 한다 (항목 모양은 metric마다
 * 다름).
 */
@Repository
public class TestsRepository {
  private final DynamoDbClient db;
  private final String tests;
  private final String regression;

  public TestsRepository(DynamoDbClient db, AutobridgeProperties properties) {
    this.db = db;
    this.tests = properties.table("tests");
    this.regression = properties.table("regression");
  }

  /** scope의 측정 칸 항목 전부 ({scope, metric, <metric>: 값}). */
  public List<JsonNode> metrics(String scope) {
    return queryAll(
        QueryRequest.builder()
            .tableName(tests)
            .keyConditionExpression("#scope = :scope")
            .expressionAttributeNames(Map.of("#scope", "scope"))
            .expressionAttributeValues(Map.of(":scope", AttributeValue.fromS(scope))));
  }

  /** site의 정기 시험 · Agent 평가 줄 중 ts가 since 이상인 것, 오래된 순. */
  public List<JsonNode> regression(String site, String since) {
    return queryAll(
        QueryRequest.builder()
            .tableName(regression)
            .keyConditionExpression("#site = :site AND #ts >= :since")
            .expressionAttributeNames(Map.of("#site", "site", "#ts", "ts"))
            .expressionAttributeValues(
                Map.of(":site", AttributeValue.fromS(site), ":since", AttributeValue.fromS(since)))
            .scanIndexForward(true));
  }

  private List<JsonNode> queryAll(QueryRequest.Builder request) {
    var items = new ArrayList<JsonNode>();
    Map<String, AttributeValue> start = null;
    do {
      var page = db.query(request.exclusiveStartKey(start).build());
      page.items().forEach(item -> items.add(DynamoJson.node(item)));
      start = page.hasLastEvaluatedKey() ? page.lastEvaluatedKey() : null;
    } while (start != null && !start.isEmpty());
    return items;
  }
}
