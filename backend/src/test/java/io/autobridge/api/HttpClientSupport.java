package io.autobridge.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpCookie;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;

/** 띄운 서버(임의 포트)에 쿠키 · CSRF 헤더를 실어 보내는 시험용 클라이언트. */
public class HttpClientSupport {
  private static final ObjectMapper JSON = new ObjectMapper();
  private final CookieManager cookies = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
  private final HttpClient client = HttpClient.newBuilder().cookieHandler(cookies).build();
  private final String base;
  private final Map<String, String> headers;

  public HttpClientSupport(int port, Map<String, String> headers) {
    this.base = "http://localhost:" + port + "/api";
    this.headers = headers;
  }

  public HttpResponse<String> send(String method, String path, String contentType, String body)
      throws Exception {
    var builder =
        HttpRequest.newBuilder(URI.create(base + path))
            .method(
                method,
                body == null
                    ? HttpRequest.BodyPublishers.noBody()
                    : HttpRequest.BodyPublishers.ofString(body));
    headers.forEach(builder::header);
    if (contentType != null) builder.header("Content-Type", contentType);
    csrf().ifPresent(token -> builder.header("X-XSRF-TOKEN", token));
    return client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
  }

  public HttpResponse<String> get(String path) throws Exception {
    return send("GET", path, null, null);
  }

  public HttpResponse<String> postJson(String path, String body) throws Exception {
    return send("POST", path, "application/json", body);
  }

  /** XSRF-TOKEN을 받고 개발용 로그인 (local 프로필). */
  public HttpClientSupport devLogin(String role) throws Exception {
    get("/v1/me");
    var login = postJson("/v1/auth/dev-login", "{\"role\":\"" + role + "\"}");
    if (login.statusCode() != 200)
      throw new IllegalStateException("dev-login " + login.statusCode());
    return this;
  }

  private java.util.Optional<String> csrf() {
    return cookies.getCookieStore().getCookies().stream()
        .filter(cookie -> cookie.getName().equals("XSRF-TOKEN"))
        .map(HttpCookie::getValue)
        .findFirst();
  }

  public static JsonNode body(HttpResponse<String> response) throws Exception {
    return JSON.readTree(response.body());
  }
}
