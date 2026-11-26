package io.autobridge.api;

import static io.autobridge.api.HttpClientSupport.body;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.http.HttpResponse;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;

/**
 * HTTP 층 동작: 오류가 모두 계약 Problem인지, 역할 · 입구 비밀 · 요청 수 제한. 저장소 없이 도는 경로만 쓴다(local 프로필, DB 호출 전에 끝나는
 * 요청).
 */
@ActiveProfiles("local")
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = {
      "autobridge.edge-secret=test-edge-secret",
      "autobridge.rate-limit.enabled=true",
      "autobridge.rate-limit.ai-per-minute=3",
      "autobridge.rate-limit.login-per-minute=3",
      // 하위 서비스 확인이 다른 작업의 고정 포트(8000 · 8001 · 9000)에 닿지 않게 닫힌 포트로
      "autobridge.ai-api-url=http://127.0.0.1:9",
      "autobridge.dynamodb-endpoint=http://127.0.0.1:9",
      "autobridge.s3-endpoint=http://127.0.0.1:9",
      "autobridge.edge-url=",
      "autobridge.health.timeout=500ms"
    })
class HttpBehaviorTest {
  @LocalServerPort int port;

  private HttpClientSupport client(String clientIp) {
    return new HttpClientSupport(
        port, Map.of("X-Edge-Secret", "test-edge-secret", "X-Client-IP", clientIp));
  }

  private static void assertProblem(HttpResponse<String> response, int status, String code)
      throws Exception {
    assertEquals(status, response.statusCode(), response.body());
    assertTrue(
        response
            .headers()
            .firstValue("Content-Type")
            .orElse("")
            .startsWith("application/problem+json"),
        response.headers().toString());
    var problem = body(response);
    assertEquals(code, problem.path("code").asText());
    assertEquals(status, problem.path("status").asInt());
    assertFalse(problem.path("requestId").asText().isBlank());
    assertTrue(problem.path("instance").asText().startsWith("/api/"));
  }

  @Test
  void frameworkErrorsUseContractProblem() throws Exception {
    var admin = client("198.51.100.1").devLogin("admin");
    assertProblem(admin.postJson("/v1/uploads", "{not json"), 400, "VALIDATION_FAILED");
    assertProblem(admin.get("/v1/no-such-path"), 404, "NOT_FOUND");
    assertProblem(admin.send("DELETE", "/v1/me", null, null), 405, "VALIDATION_FAILED");
    assertProblem(admin.send("POST", "/v1/uploads", "text/plain", "x"), 415, "VALIDATION_FAILED");
  }

  /** 요청 값 오류는 계약 Problem이고 detail에 틀린 칸이 적힌다 (타입 오류 · @Valid 모두). */
  @Test
  void invalidBodiesNameTheField() throws Exception {
    var user = client("198.51.100.8").devLogin("admin");
    var wrongType =
        user.postJson(
            "/v1/uploads",
            "{\"fileName\":\"a.pdf\",\"contentType\":\"text/csv\",\"size\":\"big\"}");
    assertProblem(wrongType, 400, "VALIDATION_FAILED");
    assertEquals("size is invalid", body(wrongType).path("detail").asText());
    var missing =
        user.postJson(
            "/v1/uploads", "{\"fileName\":\" \",\"contentType\":\"text/csv\",\"size\":1}");
    assertProblem(missing, 400, "VALIDATION_FAILED");
    assertTrue(body(missing).path("detail").asText().startsWith("fileName "));
    var decision =
        user.send(
            "PUT",
            "/v1/devices/dev_1/location",
            "application/json",
            "{\"floor\":\"1F\",\"x\":2,\"y\":0}");
    assertProblem(decision, 400, "VALIDATION_FAILED");
    assertTrue(body(decision).path("detail").asText().startsWith("x "));
  }

  /** 스모크 L2의 /actuator/health/downstream — 입구 비밀 없이 열리고, 하위 서비스가 닿지 않으면 503 DOWN. */
  @Test
  void downstreamHealthGroupChecksDependencies() throws Exception {
    var direct = new HttpClientSupport(port, Map.of());
    var health = direct.get("/actuator/health/downstream");
    assertEquals(503, health.statusCode(), health.body());
    assertEquals("DOWN", body(health).path("status").asText());
    assertEquals(200, direct.get("/actuator/health/liveness").statusCode());
  }

  @Test
  void membersCannotCallAdminOperations() throws Exception {
    var member = client("198.51.100.2").devLogin("member");
    assertProblem(member.postJson("/v1/jobs/job_1/approve", "{}"), 403, "FORBIDDEN");
    assertProblem(
        member.postJson("/v1/control-requests/ctl_1/decision", "{\"decision\":\"approve\"}"),
        403,
        "FORBIDDEN");
    assertProblem(member.postJson("/v1/devices", "{}"), 403, "FORBIDDEN");
  }

  @Test
  void anonymousGetsUnauthenticatedProblem() throws Exception {
    assertProblem(client("198.51.100.3").get("/v1/me"), 401, "UNAUTHENTICATED");
  }

  @Test
  void requestsMustComeThroughTheEntryProxy() throws Exception {
    var direct = new HttpClientSupport(port, Map.of());
    assertProblem(direct.get("/v1/me"), 403, "FORBIDDEN");
    var wrong = new HttpClientSupport(port, Map.of("X-Edge-Secret", "guess"));
    assertProblem(wrong.get("/v1/me"), 403, "FORBIDDEN");
    // ALB 상태 확인은 입구를 거치지 않는다
    assertEquals(200, direct.get("/actuator/health/liveness").statusCode());
  }

  @Test
  void aiCallsAreLimitedPerUser() throws Exception {
    var user = client("198.51.100.4").devLogin("member");
    // Idempotency-Key가 없어 저장소에 닿기 전에 400 — 그래도 한도는 센다
    for (int i = 0; i < 3; i++) assertEquals(400, user.postJson("/v1/chat", "{}").statusCode());
    var limited = user.postJson("/v1/chat", "{}");
    assertProblem(limited, 429, "RATE_LIMITED");
    assertTrue(Long.parseLong(limited.headers().firstValue("Retry-After").orElseThrow()) >= 1);
    // 다른 사용자는 따로 센다
    var other = client("198.51.100.5").devLogin("admin");
    assertEquals(400, other.postJson("/v1/chat", "{}").statusCode());
  }

  @Test
  void loginIsLimitedPerClientIp() throws Exception {
    var ip = client("198.51.100.6");
    ip.get("/v1/me");
    for (int i = 0; i < 3; i++)
      assertEquals(200, ip.postJson("/v1/auth/dev-login", "{}").statusCode());
    assertProblem(ip.postJson("/v1/auth/dev-login", "{}"), 429, "RATE_LIMITED");
    assertEquals(200, client("198.51.100.7").devLogin("admin").get("/v1/me").statusCode());
  }
}
