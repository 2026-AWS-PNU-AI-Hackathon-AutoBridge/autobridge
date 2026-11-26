package io.autobridge.api.ai;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.common.RequestContext;
import io.autobridge.api.config.AutobridgeProperties;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.JsonNodeFactory;

/**
 * ai-api 내부 API(I1~I7) 호출. 오류 규칙:
 *
 * <ul>
 *   <li>ai-api가 준 Problem의 code가 {@link #PASS_THROUGH}에 있고 상태도 같으면 같은 상태 · code로 넘긴다.
 *   <li>409 DEVICE_OFFLINE은 그대로 409 DEVICE_OFFLINE.
 *   <li>그 밖의 4xx · 5xx · 연결 실패는 502 UPSTREAM_AI_FAILED, 시간 초과는 504 UPSTREAM_TIMEOUT.
 * </ul>
 */
@Component
public class AiApiClient {
  private static final Logger log = LoggerFactory.getLogger(AiApiClient.class);
  // HTTP/1.1 고정: 기본값(HTTP/2)은 http:// 주소에 h2c 업그레이드를 보내고, uvicorn(ai-api)은 이를 잘못된 요청으로 끊는다
  private final HttpClient client =
      HttpClient.newBuilder()
          .version(HttpClient.Version.HTTP_1_1)
          .connectTimeout(Duration.ofSeconds(2))
          .build();
  private final URI base;
  private final String token;
  private final JsonMapper mapper;

  @Autowired
  public AiApiClient(AutobridgeProperties properties, JsonMapper mapper) {
    this(properties.aiApiUrl(), properties.internalToken(), mapper);
  }

  /** 주소 · 토큰을 직접 주는 생성자 (시험). */
  public AiApiClient(String base, String token, JsonMapper mapper) {
    this.base = URI.create(base.endsWith("/") ? base : base + "/");
    this.token = token;
    this.mapper = mapper;
  }

  /** 요청 · 상태 문제라 다시 해도 같은 ai-api 4xx — 502로 감추지 않고 같은 상태 · code로 화면에 알린다. */
  static final Map<String, ErrorCode> PASS_THROUGH =
      Map.of(
          "VALIDATION_FAILED", ErrorCode.VALIDATION_FAILED,
          "REVIEW_NOT_DONE", ErrorCode.REVIEW_NOT_DONE,
          "CONFLICT", ErrorCode.CONFLICT,
          "NOT_FOUND", ErrorCode.NOT_FOUND);

  /** 응답 본문을 정해진 record로 읽는다. 모양이 다르면 502 UPSTREAM_AI_FAILED. */
  public <T> T post(String path, Object body, Duration timeout, Class<T> type) {
    JsonNode response = post(path, body, timeout);
    try {
      return mapper.treeToValue(response, type);
    } catch (JacksonException error) {
      log.warn("ai-api {} 응답 모양이 다름", path, error);
      throw new ApiException(ErrorCode.UPSTREAM_AI_FAILED, "AI 응답 실패", error);
    }
  }

  /** 응답 본문 그대로 (화면에 그대로 넘기는 I1 · I2 · I5 결과). 빈 본문이면 빈 객체. */
  public JsonNode post(String path, Object body, Duration timeout) {
    if (token.isBlank())
      throw new ApiException(ErrorCode.UPSTREAM_AI_FAILED, "AI 내부 토큰이 설정되지 않았습니다.");
    try {
      var request =
          HttpRequest.newBuilder(base.resolve(path.replaceFirst("^/", "")))
              .timeout(timeout)
              .header("Content-Type", "application/json")
              .header("X-Internal-Token", token);
      String requestId = RequestContext.requestId();
      if (requestId != null) request.header("X-Request-Id", requestId);
      var response =
          client.send(
              request
                  .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body)))
                  .build(),
              HttpResponse.BodyHandlers.ofString());
      if (response.statusCode() == 409 && offline(response.body()))
        throw new ApiException(ErrorCode.DEVICE_OFFLINE, "설비가 응답하지 않습니다.");
      var passed = passThrough(response.statusCode(), response.body());
      if (passed != null) throw passed;
      if (response.statusCode() < 200 || response.statusCode() >= 300) {
        // ai-api의 detail은 화면에 보내지 않고 로그에만 남긴다
        log.warn("ai-api {} → {} {}", path, response.statusCode(), abbreviate(response.body()));
        throw new ApiException(ErrorCode.UPSTREAM_AI_FAILED, "AI 응답 실패");
      }
      return response.body().isBlank()
          ? JsonNodeFactory.instance.objectNode()
          : mapper.readTree(response.body());
    } catch (HttpTimeoutException error) {
      throw new ApiException(ErrorCode.UPSTREAM_TIMEOUT, "AI 응답 시간이 초과됐습니다.", error);
    } catch (ApiException error) {
      throw error;
    } catch (Exception error) {
      if (error instanceof InterruptedException) Thread.currentThread().interrupt();
      throw new ApiException(ErrorCode.UPSTREAM_AI_FAILED, "AI 서비스에 연결할 수 없습니다.", error);
    }
  }

  /**
   * ai-api Problem(4xx)의 code가 PASS_THROUGH에 있고 상태도 같으면 그 code · 설명(title + detail)으로 된
   * ApiException, 아니면 null (예: 깨진 문서 → 400 VALIDATION_FAILED, I4 규칙 검사 실패 → 409 CONFLICT).
   */
  ApiException passThrough(int status, String body) {
    if (status < 400 || status >= 500) return null;
    try {
      var problem = mapper.readTree(body);
      var expected = PASS_THROUGH.get(problem.path("code").asString(""));
      if (expected == null || expected.status().value() != status) return null;
      String title = problem.path("title").asString("");
      String detail = problem.path("detail").asString("");
      String message = detail.isBlank() ? title : title.isBlank() ? detail : title + " " + detail;
      return new ApiException(expected, message);
    } catch (JacksonException error) {
      return null;
    }
  }

  /** ai-api Problem의 code가 DEVICE_OFFLINE이면 F3 계약의 409 DEVICE_OFFLINE으로 그대로 넘긴다. */
  private boolean offline(String body) {
    try {
      return "DEVICE_OFFLINE".equals(mapper.readTree(body).path("code").asString(""));
    } catch (JacksonException error) {
      return false;
    }
  }

  /** 상태 확인(health group downstream): ai-api {@code GET /health}가 2xx인지. */
  public boolean healthy(Duration timeout) throws Exception {
    var response =
        client.send(
            HttpRequest.newBuilder(base.resolve("health")).timeout(timeout).GET().build(),
            HttpResponse.BodyHandlers.discarding());
    return response.statusCode() / 100 == 2;
  }

  private static String abbreviate(String body) {
    return body.length() > 500 ? body.substring(0, 500) + "…" : body;
  }
}
