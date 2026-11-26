package io.autobridge.api.common;

import io.autobridge.api.config.AutobridgeProperties;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.ConditionalCheckFailedException;
import software.amazon.awssdk.services.dynamodb.model.DeleteItemRequest;
import software.amazon.awssdk.services.dynamodb.model.GetItemRequest;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.dynamodb.model.UpdateItemRequest;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.JsonNodeFactory;

/**
 * Idempotency-Key 처리 (autobridge_idempotency, 24시간). 키는 사용자 · 메서드 · 경로별이고, 같은 키에 다른 본문이면 409
 * IDEMPOTENCY_CONFLICT. 성공 · 4xx는 응답을 저장해 그대로 다시 주고, 5xx는 키를 지워 다시 시도할 수 있게 한다.
 *
 * <p>HTTP 타입을 모른다. 웹 계층(common.web.IdempotentRequests)이 요청에서 키를 만들고 결과를 ResponseEntity로 바꾼다.
 */
@Service
public class IdempotencyService {
  private static final Logger log = LoggerFactory.getLogger(IdempotencyService.class);
  static final long TTL_SECONDS = 86_400;
  private final DynamoDbClient db;
  private final JsonMapper json;
  private final String table;

  public IdempotencyService(DynamoDbClient db, JsonMapper json, AutobridgeProperties properties) {
    this.db = db;
    this.json = json;
    this.table = properties.table("idempotency");
  }

  /** 멱등 키 — 사용자 · 헤더 값 · 메서드 · 요청 경로. 로그인 전이면 사용자는 anonymous. */
  public record Key(String userId, String key, String method, String path) {
    String pk() {
      return (userId == null ? "anonymous" : userId) + "#" + key + "#" + method + "#" + path;
    }
  }

  /** 저장 · 재생하는 응답: 상태 · 본문 · Location(없으면 null). */
  public record StoredResponse(int status, Object body, String location) {
    public static StoredResponse ok(Object body) {
      return new StoredResponse(200, body, null);
    }

    public static StoredResponse created(Object body) {
      return new StoredResponse(201, body, null);
    }

    public static StoredResponse accepted(Object body, String location) {
      return new StoredResponse(202, body, location);
    }
  }

  public StoredResponse run(Key key, Object body, Supplier<StoredResponse> work) {
    if (!uuid(key.key())) throw ApiException.invalid("Idempotency-Key must be a UUID");
    var itemKey = Map.of("pk", AttributeValue.fromS(key.pk()));
    String hash = hash(body);
    if (!reserve(key.pk(), hash)) return replay(itemKey, hash);

    StoredResponse response;
    try {
      response = work.get();
    } catch (ApiException error) {
      if (error.status().is4xxClientError()) {
        var problem =
            Problem.of(
                error.errorCode(), error.getMessage(), key.path(), RequestContext.requestId());
        // 4xx는 부작용이 없으니 저장하지 못하면 키를 풀어 다시 검사받게 한다
        if (!complete(itemKey, new StoredResponse(problem.status(), problem, null)))
          release(itemKey);
      } else release(itemKey);
      throw error;
    } catch (RuntimeException error) {
      release(itemKey);
      throw error;
    }
    // 작업은 이미 끝났으므로 저장에 실패해도 키를 지우지 않는다. 지우면 같은 키로 다시 보낼 때 한 번 더 실행된다.
    // 키는 in_progress로 남아 TTL까지 409(Retry-After)를 준다
    complete(itemKey, response);
    return response;
  }

  private static boolean uuid(String value) {
    if (value == null) return false;
    try {
      UUID.fromString(value);
      return true;
    } catch (IllegalArgumentException malformed) {
      return false;
    }
  }

  /** 같은 내용이면 칸 순서와 상관없이 같은 해시 (객체 칸을 이름순으로 정렬해 직렬화). */
  private String hash(Object body) {
    try {
      byte[] canonical =
          json.writeValueAsString(sorted(json.valueToTree(body))).getBytes(StandardCharsets.UTF_8);
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(canonical));
    } catch (NoSuchAlgorithmException | JacksonException error) {
      throw new IllegalStateException("Cannot hash request body", error);
    }
  }

  private static JsonNode sorted(JsonNode node) {
    if (node == null) return JsonNodeFactory.instance.nullNode();
    if (node.isObject()) {
      var fields = new TreeMap<String, JsonNode>();
      node.properties().forEach(entry -> fields.put(entry.getKey(), sorted(entry.getValue())));
      var result = JsonNodeFactory.instance.objectNode();
      fields.forEach(result::set);
      return result;
    }
    if (node.isArray()) {
      var result = JsonNodeFactory.instance.arrayNode();
      node.values().forEach(child -> result.add(sorted(child)));
      return result;
    }
    return node;
  }

  /** 키를 처음 잡으면 true, 이미 있으면 false. */
  private boolean reserve(String pk, String hash) {
    Instant now = Instant.now();
    try {
      db.putItem(
          PutItemRequest.builder()
              .tableName(table)
              .item(
                  Map.of(
                      "pk",
                      AttributeValue.fromS(pk),
                      "requestHash",
                      AttributeValue.fromS(hash),
                      "state",
                      AttributeValue.fromS("in_progress"),
                      "createdAt",
                      AttributeValue.fromS(now.toString()),
                      "ttl",
                      AttributeValue.fromN(
                          Long.toString(now.plusSeconds(TTL_SECONDS).getEpochSecond()))))
              .conditionExpression("attribute_not_exists(pk)")
              .build());
      return true;
    } catch (ConditionalCheckFailedException existing) {
      return false;
    }
  }

  private StoredResponse replay(Map<String, AttributeValue> itemKey, String hash) {
    var stored =
        db.getItem(
                GetItemRequest.builder().tableName(table).key(itemKey).consistentRead(true).build())
            .item();
    if (stored.isEmpty() || !hash.equals(stored.get("requestHash").s()))
      throw new ApiException(
          ErrorCode.IDEMPOTENCY_CONFLICT, "The key was used with a different request");
    if (!"completed".equals(stored.get("state").s()))
      throw new ApiException(ErrorCode.CONFLICT, Problem.IN_PROGRESS);
    int status = Integer.parseInt(stored.get("statusCode").n());
    JsonNode body;
    try {
      body = json.readTree(stored.get("responseBody").s());
    } catch (JacksonException error) {
      throw new IllegalStateException("Stored idempotent response is unreadable", error);
    }
    var location = stored.get("location");
    return new StoredResponse(
        status, body, location == null || location.s().isBlank() ? null : location.s());
  }

  /** 응답을 저장. 실패하면 false(경고 로그). */
  private boolean complete(Map<String, AttributeValue> itemKey, StoredResponse response) {
    try {
      db.updateItem(
          UpdateItemRequest.builder()
              .tableName(table)
              .key(itemKey)
              .updateExpression(
                  "SET #state = :done, statusCode = :code, responseBody = :body, #loc = :loc")
              .expressionAttributeNames(Map.of("#state", "state", "#loc", "location"))
              .expressionAttributeValues(
                  Map.of(
                      ":done",
                      AttributeValue.fromS("completed"),
                      ":code",
                      AttributeValue.fromN(Integer.toString(response.status())),
                      ":body",
                      AttributeValue.fromS(json.writeValueAsString(response.body())),
                      ":loc",
                      AttributeValue.fromS(response.location() == null ? "" : response.location())))
              .build());
      return true;
    } catch (RuntimeException error) {
      // 저장 실패(스로틀 · 시간 초과 · 직렬화)는 응답을 잃지 않게 로그만 남긴다
      log.warn("멱등 응답을 저장하지 못함 ({})", itemKey.get("pk").s(), error);
      return false;
    }
  }

  private void release(Map<String, AttributeValue> itemKey) {
    try {
      db.deleteItem(DeleteItemRequest.builder().tableName(table).key(itemKey).build());
    } catch (RuntimeException error) {
      log.warn("멱등 키를 풀지 못함 ({}) — TTL로 사라짐", itemKey.get("pk").s(), error);
    }
  }
}
