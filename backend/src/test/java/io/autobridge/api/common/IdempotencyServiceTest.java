package io.autobridge.api.common;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.common.IdempotencyService.Key;
import io.autobridge.api.common.IdempotencyService.StoredResponse;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TreeMap;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.DeleteItemRequest;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.dynamodb.model.UpdateItemRequest;

class IdempotencyServiceTest {
  private final DynamoDbClient db = Mockito.mock(DynamoDbClient.class);
  private final IdempotencyService service =
      new IdempotencyService(db, TestJson.JSON, TestProps.props());

  private static Key key() {
    return new Key(null, "018f5410-72b8-7b0d-8a4f-30e6874593fd", "POST", "/api/v1/jobs");
  }

  @Test
  void cachesClientErrorAsProblemResponse() {
    assertThrows(
        ApiException.class,
        () ->
            service.run(
                key(),
                Map.of("x", 1),
                () -> {
                  throw ApiException.invalid("Invalid request");
                }));

    var captured = ArgumentCaptor.forClass(UpdateItemRequest.class);
    Mockito.verify(db).updateItem(captured.capture());
    var values = captured.getValue().expressionAttributeValues();
    assertEquals("400", values.get(":code").n());
    var stored = TestJson.tree(values.get(":body").s());
    assertEquals("VALIDATION_FAILED", stored.path("code").asString());
    assertEquals("/api/v1/jobs", stored.path("instance").asString());
    Mockito.verify(db, Mockito.never()).deleteItem(Mockito.any(DeleteItemRequest.class));
  }

  @Test
  void deletesReservationAfterServerError() {
    assertThrows(
        ApiException.class,
        () ->
            service.run(
                key(),
                Map.of("x", 1),
                () -> {
                  throw new ApiException(ErrorCode.UPSTREAM_AI_FAILED, "Unavailable");
                }));

    Mockito.verify(db).deleteItem(Mockito.any(DeleteItemRequest.class));
  }

  @Test
  void storeFailureAfterSuccessKeepsKeyAndReturnsResponse() {
    Mockito.when(db.updateItem(Mockito.any(UpdateItemRequest.class)))
        .thenThrow(new IllegalStateException("throttled"));

    var response =
        service.run(
            key(),
            Map.of("x", 1),
            () -> StoredResponse.accepted(Map.of("jobId", "job_1"), "/api/v1/jobs/job_1"));

    assertEquals(202, response.status());
    assertEquals("/api/v1/jobs/job_1", response.location());
    // 지우면 같은 키로 다시 보냈을 때 작업이 한 번 더 돈다
    Mockito.verify(db, Mockito.never()).deleteItem(Mockito.any(DeleteItemRequest.class));
  }

  @Test
  void clientErrorIsReturnedEvenWhenItCannotBeStored() {
    Mockito.when(db.updateItem(Mockito.any(UpdateItemRequest.class)))
        .thenThrow(new IllegalStateException("throttled"));

    var error =
        assertThrows(
            ApiException.class,
            () ->
                service.run(
                    key(),
                    Map.of("x", 1),
                    () -> {
                      throw ApiException.invalid("bad");
                    }));
    assertEquals("VALIDATION_FAILED", error.code());
    Mockito.verify(db).deleteItem(Mockito.any(DeleteItemRequest.class));
  }

  @Test
  void keyMustBeUuid() {
    var missing = new Key(null, null, "POST", "/api/v1/jobs");
    var error =
        assertThrows(
            ApiException.class, () -> service.run(missing, Map.of(), () -> StoredResponse.ok(1)));
    assertEquals(ErrorCode.VALIDATION_FAILED, error.errorCode());
    Mockito.verifyNoInteractions(db);
  }

  @Test
  void bodyHashIgnoresFieldOrderAndKeyIsPerUser() {
    var first = new LinkedHashMap<String, Object>();
    first.put("a", 1);
    first.put("b", Map.of("y", 2, "x", 1));
    var second = new LinkedHashMap<String, Object>();
    second.put("b", new TreeMap<>(Map.of("x", 1, "y", 2)));
    second.put("a", 1);
    var puts = ArgumentCaptor.forClass(PutItemRequest.class);
    service.run(key(), first, () -> StoredResponse.ok(Map.of()));
    service.run(key(), second, () -> StoredResponse.ok(Map.of()));
    Mockito.verify(db, Mockito.times(2)).putItem(puts.capture());
    assertEquals(
        puts.getAllValues().get(0).item().get("requestHash"),
        puts.getAllValues().get(1).item().get("requestHash"));
    assertTrue(puts.getValue().item().get("pk").s().startsWith("anonymous#"));

    service.run(
        new Key("usr_1", key().key(), "POST", "/api/v1/jobs"),
        first,
        () -> StoredResponse.ok(Map.of()));
    Mockito.verify(db, Mockito.times(3)).putItem(puts.capture());
    assertTrue(puts.getValue().item().get("pk").s().startsWith("usr_1#"));
  }
}
