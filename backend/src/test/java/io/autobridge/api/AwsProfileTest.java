package io.autobridge.api;

import static io.autobridge.api.HttpClientSupport.body;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ActiveProfiles;

/** aws 프로필: 개발용 로그인이 없고, 로그인 시작은 서버 세션 없이 서명 쿠키로, 필수 설정이 빠지면 기동 실패. */
@ActiveProfiles("aws")
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = {
      AwsProfileTest.SESSION_KEY,
      "autobridge.bucket=autobridge-test",
      "autobridge.sfn-pipeline-arn=arn:aws:states:ap-northeast-2:123456789012:stateMachine:test",
      "autobridge.iot-data-endpoint=example-ats.iot.ap-northeast-2.amazonaws.com",
      "autobridge.internal-token=test-token",
      "autobridge.ai-api-url=http://ai-api:8000",
      "autobridge.edge-secret=test-edge-secret",
      "autobridge.public-url=https://autobridge.example",
      "GOOGLE_CLIENT_ID=test-client",
      "GOOGLE_CLIENT_SECRET=test-secret",
      "AUTOBRIDGE_PUBLIC_URL=https://autobridge.example"
    })
class AwsProfileTest {
  static final String SESSION_KEY =
      "autobridge.session-key=aws-profile-test-session-key-0123456789";

  @LocalServerPort int port;
  @Autowired ApplicationContext context;

  private HttpClientSupport client() {
    return new HttpClientSupport(port, Map.of("X-Edge-Secret", "test-edge-secret"));
  }

  @Test
  void devLoginDoesNotExist() throws Exception {
    assertTrue(
        context
            .getBeansOfType(io.autobridge.api.auth.AuthController.DevLoginController.class)
            .isEmpty());
    var client = client();
    client.get("/v1/me");
    var login = client.postJson("/v1/auth/dev-login", "{\"role\":\"admin\"}");
    assertNotEquals(200, login.statusCode());
    assertEquals(401, client.get("/v1/me").statusCode());
  }

  @Test
  void googleLoginStartsWithoutServerSession() throws Exception {
    var start = client().get("/oauth2/authorization/google");
    assertEquals(302, start.statusCode());
    assertTrue(
        start
            .headers()
            .firstValue("Location")
            .orElse("")
            .startsWith("https://accounts.google.com/"));
    var cookies = start.headers().allValues("Set-Cookie");
    assertTrue(cookies.stream().anyMatch(c -> c.startsWith("AB_OAUTH2=")), cookies.toString());
    assertTrue(
        cookies.stream()
            .filter(c -> c.startsWith("AB_OAUTH2="))
            .allMatch(c -> c.contains("HttpOnly") && c.contains("Secure")),
        cookies.toString());
    assertFalse(cookies.stream().anyMatch(c -> c.startsWith("JSESSIONID")), cookies.toString());
  }

  @Test
  void unknownPathIsProblemEvenBeforeLogin() throws Exception {
    var response = client().get("/v1/no-such-path");
    assertEquals(401, response.statusCode());
    assertEquals("UNAUTHENTICATED", body(response).path("code").asText());
  }

  @Test
  void missingRequiredSettingStopsStartup() {
    var app = new SpringApplicationBuilder(AutobridgeApplication.class).profiles("aws");
    // 명령줄 인자 = application.yml보다 앞선다. bucket · SFN · IoT 끝점 · 입구 비밀 등이 비어 있음
    var error =
        assertThrows(
            Exception.class,
            () ->
                app.run(
                    "--server.port=0",
                    "--" + SESSION_KEY,
                    "--GOOGLE_CLIENT_ID=test-client",
                    "--GOOGLE_CLIENT_SECRET=test-secret"));
    var messages = new StringBuilder();
    for (Throwable t = error; t != null; t = t.getCause()) messages.append(t).append('\n');
    assertTrue(messages.toString().contains("autobridge"), messages.toString());
    assertTrue(messages.toString().contains("bucket"), messages.toString());
  }
}
