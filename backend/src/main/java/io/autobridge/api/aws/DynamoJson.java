package io.autobridge.api.aws;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * DynamoDB 항목 ↔ JSON 트리 ↔ 도메인 record. 저장소는 이 변환으로 항목을 record로 읽고 record를 항목으로 쓴다.
 *
 * <p>숫자: 소수점 아래가 없으면 정수 노드(int · long · BigInteger), 있으면 BigDecimal 그대로. 문자열 · 숫자 · 참거짓 · null · 객체
 * · 배열이 아닌 값(바이너리 · 임의 객체)은 조용히 글자로 바꾸지 않고 IllegalArgumentException을 낸다.
 */
@Component
public class DynamoJson {
  private static final JsonNodeFactory NODES = JsonNodeFactory.instance;
  private static final BigInteger LONG_MIN = BigInteger.valueOf(Long.MIN_VALUE);
  private static final BigInteger LONG_MAX = BigInteger.valueOf(Long.MAX_VALUE);
  private final JsonMapper json;

  public DynamoJson(JsonMapper json) {
    this.json = json;
  }

  /** 항목을 record로. 항목에 없는 칸은 null, record에 없는 칸은 버린다. */
  public <T> T read(Map<String, AttributeValue> item, Class<T> type) {
    return json.treeToValue(node(item), type);
  }

  /** 트리 노드를 record로 (객체가 아니면 null). */
  public <T> T read(JsonNode node, Class<T> type) {
    return node == null || !node.isObject() ? null : json.treeToValue(node, type);
  }

  /** record · 값 → 항목 칸 전부 (null 칸은 NULL 속성으로). */
  public Map<String, AttributeValue> item(Object value) {
    var tree = json.valueToTree(value);
    if (!(tree instanceof ObjectNode object))
      throw new IllegalArgumentException("Item must be an object: " + value.getClass());
    return attributes(object);
  }

  /** record · 값 하나 → 속성. */
  public AttributeValue attribute(Object value) {
    JsonNode tree = json.valueToTree(value);
    return attribute(tree);
  }

  public JsonNode tree(Object value) {
    return json.valueToTree(value);
  }

  public static ObjectNode node(Map<String, AttributeValue> item) {
    var object = NODES.objectNode();
    if (item != null) item.forEach((key, value) -> object.set(key, node(value)));
    return object;
  }

  public static JsonNode node(AttributeValue value) {
    if (value == null || Boolean.TRUE.equals(value.nul())) return NODES.nullNode();
    if (value.s() != null) return NODES.stringNode(value.s());
    if (value.n() != null) return number(new BigDecimal(value.n()));
    if (value.bool() != null) return NODES.booleanNode(value.bool());
    if (value.hasM()) return node(value.m());
    if (value.hasL()) {
      var array = NODES.arrayNode();
      value.l().forEach(item -> array.add(node(item)));
      return array;
    }
    throw new IllegalArgumentException("Unsupported DynamoDB attribute type: " + value.type());
  }

  public static Map<String, AttributeValue> attributes(ObjectNode object) {
    var result = new LinkedHashMap<String, AttributeValue>();
    object.properties().forEach(entry -> result.put(entry.getKey(), attribute(entry.getValue())));
    return result;
  }

  public static AttributeValue attribute(JsonNode node) {
    if (node == null || node.isNull() || node.isMissingNode())
      return AttributeValue.builder().nul(true).build();
    if (node.isString()) return AttributeValue.fromS(node.stringValue());
    if (node.isNumber()) return AttributeValue.fromN(node.numberValue().toString());
    if (node.isBoolean()) return AttributeValue.fromBool(node.booleanValue());
    if (node instanceof ObjectNode object) return AttributeValue.fromM(attributes(object));
    if (node.isArray()) {
      var list = new ArrayList<AttributeValue>();
      node.values().forEach(item -> list.add(attribute(item)));
      return AttributeValue.fromL(list);
    }
    throw new IllegalArgumentException("Unsupported value for DynamoDB: " + node.getNodeType());
  }

  private static JsonNode number(BigDecimal value) {
    BigDecimal whole = value.signum() == 0 ? BigDecimal.ZERO : value.stripTrailingZeros();
    if (whole.scale() > 0) return NODES.numberNode(value);
    BigInteger integer = whole.toBigIntegerExact();
    if (integer.bitLength() < 32) return NODES.numberNode(integer.intValue());
    if (integer.compareTo(LONG_MIN) >= 0 && integer.compareTo(LONG_MAX) <= 0)
      return NODES.numberNode(integer.longValue());
    return NODES.numberNode(integer);
  }
}
