package io.autobridge.api.support;

import io.autobridge.api.aws.DynamoJson;
import io.autobridge.api.config.JacksonConfig;
import java.util.Map;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** 시험용 JSON — 운영과 같은 규칙의 Jackson 3 매퍼, 글 → 트리 · record, DynamoDB 항목 만들기. */
public final class TestJson {
  public static final JsonMapper JSON = JacksonConfig.jsonMapper();
  public static final DynamoJson ITEMS = new DynamoJson(JSON);

  private TestJson() {}

  /** 작은따옴표를 큰따옴표로 바꿔 읽는다 (시험 본문을 짧게 쓰려고). */
  public static JsonNode tree(String json) {
    return JSON.readTree(json.replace('\'', '"'));
  }

  public static ObjectNode object(String json) {
    return (ObjectNode) tree(json);
  }

  public static <T> T read(String json, Class<T> type) {
    return JSON.treeToValue(tree(json), type);
  }

  /** JSON 글 그대로 트리로 (작은따옴표를 바꾸지 않음 — 계약 예시 등). */
  public static JsonNode raw(String json) {
    return JSON.readTree(json);
  }

  /** JSON 글 그대로 읽기 (작은따옴표를 바꾸지 않음). */
  public static <T> T parse(String json, Class<T> type) {
    return JSON.readValue(json, type);
  }

  public static JsonNode tree(Object value) {
    return JSON.valueToTree(value);
  }

  /** JSON 글 → DynamoDB 항목. */
  public static Map<String, AttributeValue> item(String json) {
    return DynamoJson.attributes(object(json));
  }

  public static String write(Object value) {
    return JSON.writeValueAsString(value);
  }
}
