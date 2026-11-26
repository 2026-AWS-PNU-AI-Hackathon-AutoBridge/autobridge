package io.autobridge.api.auth;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.common.Ids;
import io.autobridge.api.config.AutobridgeProperties;
import java.time.Instant;
import java.util.LinkedHashMap;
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

@Repository
public class UserRepository {
  private final DynamoDbClient db;
  private final String table;

  public UserRepository(DynamoDbClient db, AutobridgeProperties properties) {
    this.db = db;
    this.table = properties.table("users");
  }

  /** 로그인한 계정 — 세션에 담는 userId와 지금 sessionVersion. */
  public record Account(String userId, long sessionVersion) {}

  /** 첫 로그인이 가입. 같은 계정이 동시에 처음 들어와도 googleSub 조건으로 1명만 생긴다. */
  public Account findOrCreate(
      String googleSub, String email, String name, String pictureUrl, Role role) {
    String now = Instant.now().toString();
    var item = new LinkedHashMap<String, AttributeValue>();
    item.put("googleSub", AttributeValue.fromS(googleSub));
    item.put("userId", AttributeValue.fromS(Ids.next("usr_")));
    item.put("email", AttributeValue.fromS(email));
    item.put("name", AttributeValue.fromS(name == null ? "" : name));
    item.put(
        "pictureUrl",
        pictureUrl == null
            ? AttributeValue.builder().nul(true).build()
            : AttributeValue.fromS(pictureUrl));
    item.put("role", AttributeValue.fromS(role.value()));
    item.put("createdAt", AttributeValue.fromS(now));
    item.put("lastLoginAt", AttributeValue.fromS(now));
    try {
      db.putItem(
          PutItemRequest.builder()
              .tableName(table)
              .item(item)
              .conditionExpression("attribute_not_exists(googleSub)")
              .build());
      return new Account(item.get("userId").s(), 0);
    } catch (ConditionalCheckFailedException existing) {
      db.updateItem(
          UpdateItemRequest.builder()
              .tableName(table)
              .key(Map.of("googleSub", AttributeValue.fromS(googleSub)))
              .updateExpression(
                  "SET lastLoginAt = :now, email = :email, #name = :name, #role = :role, pictureUrl = :picture")
              .expressionAttributeNames(Map.of("#name", "name", "#role", "role"))
              .expressionAttributeValues(
                  Map.of(
                      ":now",
                      AttributeValue.fromS(now),
                      ":email",
                      AttributeValue.fromS(email),
                      ":name",
                      AttributeValue.fromS(name == null ? "" : name),
                      ":role",
                      AttributeValue.fromS(role.value()),
                      ":picture",
                      pictureUrl == null
                          ? AttributeValue.builder().nul(true).build()
                          : AttributeValue.fromS(pictureUrl)))
              .build());
      var stored =
          db.getItem(
                  GetItemRequest.builder()
                      .tableName(table)
                      .key(Map.of("googleSub", AttributeValue.fromS(googleSub)))
                      .consistentRead(true)
                      .build())
              .item();
      return new Account(stored.get("userId").s(), version(stored));
    }
  }

  /** 세션 회수 기준. 없으면 0. */
  public long sessionVersion(String googleSub) {
    var item =
        db.getItem(
                GetItemRequest.builder()
                    .tableName(table)
                    .key(Map.of("googleSub", AttributeValue.fromS(googleSub)))
                    .projectionExpression("sessionVersion")
                    .consistentRead(true)
                    .build())
            .item();
    return version(item);
  }

  /** 이 계정의 모든 세션을 무효로 (로그아웃). 새 값을 돌려준다. */
  public long revokeSessions(String googleSub) {
    var updated =
        db.updateItem(
                UpdateItemRequest.builder()
                    .tableName(table)
                    .key(Map.of("googleSub", AttributeValue.fromS(googleSub)))
                    .updateExpression("ADD sessionVersion :one")
                    .conditionExpression("attribute_exists(googleSub)")
                    .expressionAttributeValues(Map.of(":one", AttributeValue.fromN("1")))
                    .returnValues(ReturnValue.UPDATED_NEW)
                    .build())
            .attributes();
    return version(updated);
  }

  private static long version(Map<String, AttributeValue> item) {
    var value = item == null ? null : item.get("sessionVersion");
    return value == null || value.n() == null ? 0 : Long.parseLong(value.n());
  }

  /** 계약 Me 칸. 역할은 저장된 값이고, 화면에는 AuthController가 지금 허용 목록의 역할로 바꿔 준다. */
  public AuthController.Me byUserId(String userId) {
    var users =
        db.query(
                QueryRequest.builder()
                    .tableName(table)
                    .indexName("byUserId")
                    .keyConditionExpression("userId = :id")
                    .expressionAttributeValues(Map.of(":id", AttributeValue.fromS(userId)))
                    .limit(1)
                    .build())
            .items();
    if (users.isEmpty())
      throw new ApiException(ErrorCode.UNAUTHENTICATED, "Session user not found");
    var item = users.getFirst();
    String role = text(item, "role");
    return new AuthController.Me(
        text(item, "userId"),
        text(item, "email"),
        text(item, "name"),
        text(item, "pictureUrl"),
        role == null ? null : Role.of(role),
        text(item, "createdAt"));
  }

  private static String text(Map<String, AttributeValue> item, String key) {
    var value = item.get(key);
    return value == null || Boolean.TRUE.equals(value.nul()) ? null : value.s();
  }
}
