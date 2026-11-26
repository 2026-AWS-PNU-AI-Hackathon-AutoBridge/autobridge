package io.autobridge.api.ai;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import io.autobridge.api.support.TestJson;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class AiApiClientTest {
  private final AiApiClient client = new AiApiClient("http://localhost:1", "token", TestJson.JSON);

  private static String problem(int status, String code) {
    return "{\"title\":\"올린 문서를 읽을 수 없습니다.\",\"status\":"
        + status
        + ",\"detail\":\"No /Root object\",\"code\":\""
        + code
        + "\"}";
  }

  @Test
  void passesRequestAndStateProblemsThrough() {
    var error = client.passThrough(400, problem(400, "VALIDATION_FAILED"));
    assertEquals(HttpStatus.BAD_REQUEST, error.status());
    assertEquals("VALIDATION_FAILED", error.code());
    assertEquals("올린 문서를 읽을 수 없습니다. No /Root object", error.getMessage());
    assertEquals(HttpStatus.CONFLICT, client.passThrough(409, problem(409, "CONFLICT")).status());
    assertEquals(
        "REVIEW_NOT_DONE", client.passThrough(409, problem(409, "REVIEW_NOT_DONE")).code());
  }

  @Test
  void keepsOtherFailuresAsUpstream() {
    assertNull(client.passThrough(500, problem(500, "INTERNAL")));
    assertNull(client.passThrough(502, problem(502, "UPSTREAM_AI_FAILED")));
    assertNull(client.passThrough(401, problem(401, "UNAUTHENTICATED")));
    assertNull(client.passThrough(400, problem(409, "CONFLICT")));
    assertNull(client.passThrough(400, "not json"));
    assertNull(client.passThrough(200, "{}"));
  }
}
