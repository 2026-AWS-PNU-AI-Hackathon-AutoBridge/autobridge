package io.autobridge.api.auth;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseCookie;
import org.springframework.security.oauth2.client.web.AuthorizationRequestRepository;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationRequest;
import org.springframework.security.oauth2.core.endpoint.OAuth2ParameterNames;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/**
 * 로그인 시작 정보(state · nonce · PKCE)를 서버 세션 대신 서명한 짧은 쿠키에 둔다. 콜백이 다른 ECS 작업으로 가도 로그인이 끝나고, JSESSIONID가
 * 생기지 않는다. 쿠키는 콜백 경로에만 보낸다.
 */
public class CookieAuthorizationRequestRepository
    implements AuthorizationRequestRepository<OAuth2AuthorizationRequest> {
  static final String COOKIE = "AB_OAUTH2";
  private static final Logger log =
      LoggerFactory.getLogger(CookieAuthorizationRequestRepository.class);
  private static final Duration TTL = Duration.ofMinutes(5);
  private final SessionCodec codec;
  private final JsonMapper json;
  private final boolean secure;

  public CookieAuthorizationRequestRepository(SessionCodec codec, JsonMapper json, boolean secure) {
    this.codec = codec;
    this.json = json;
    this.secure = secure;
  }

  @Override
  public OAuth2AuthorizationRequest loadAuthorizationRequest(HttpServletRequest request) {
    String state = request.getParameter(OAuth2ParameterNames.STATE);
    if (state == null) return null;
    OAuth2AuthorizationRequest stored = read(request);
    return stored != null && state.equals(stored.getState()) ? stored : null;
  }

  @Override
  public void saveAuthorizationRequest(
      OAuth2AuthorizationRequest authorization,
      HttpServletRequest request,
      HttpServletResponse response) {
    if (authorization == null) {
      clear(request, response);
      return;
    }
    var stored =
        new Stored(
            Instant.now().plus(TTL).getEpochSecond(),
            authorization.getAuthorizationUri(),
            authorization.getClientId(),
            authorization.getRedirectUri(),
            List.copyOf(authorization.getScopes()),
            authorization.getState(),
            authorization.getAdditionalParameters(),
            authorization.getAttributes(),
            authorization.getAuthorizationRequestUri());
    write(request, response, codec.seal(json.writeValueAsBytes(stored)), TTL);
  }

  @Override
  public OAuth2AuthorizationRequest removeAuthorizationRequest(
      HttpServletRequest request, HttpServletResponse response) {
    OAuth2AuthorizationRequest stored = loadAuthorizationRequest(request);
    clear(request, response);
    return stored;
  }

  /** 쿠키에 담는 로그인 시작 정보. 두 Map은 Spring OAuth2AuthorizationRequest의 칸 모양 그대로다. */
  record Stored(
      long exp,
      String authorizationUri,
      String clientId,
      String redirectUri,
      List<String> scopes,
      String state,
      Map<String, Object> additionalParameters,
      Map<String, Object> attributes,
      String authorizationRequestUri) {}

  private OAuth2AuthorizationRequest read(HttpServletRequest request) {
    if (request.getCookies() == null) return null;
    for (Cookie cookie : request.getCookies()) {
      if (!COOKIE.equals(cookie.getName())) continue;
      byte[] payload = codec.open(cookie.getValue());
      if (payload == null) return null;
      try {
        Stored stored = json.readValue(payload, Stored.class);
        if (stored.exp() < Instant.now().getEpochSecond()) return null;
        return OAuth2AuthorizationRequest.authorizationCode()
            .authorizationUri(stored.authorizationUri())
            .clientId(stored.clientId())
            .redirectUri(stored.redirectUri())
            .scopes(new LinkedHashSet<>(stored.scopes()))
            .state(stored.state())
            .additionalParameters(stored.additionalParameters())
            .attributes(stored.attributes())
            .authorizationRequestUri(stored.authorizationRequestUri())
            .build();
      } catch (JacksonException | IllegalArgumentException broken) {
        log.debug("로그인 시작 쿠키를 읽을 수 없음: {}", broken.getMessage());
        return null;
      }
    }
    return null;
  }

  private void clear(HttpServletRequest request, HttpServletResponse response) {
    write(request, response, "", Duration.ZERO);
  }

  private void write(
      HttpServletRequest request, HttpServletResponse response, String value, Duration maxAge) {
    response.addHeader(
        "Set-Cookie",
        ResponseCookie.from(COOKIE, value)
            .httpOnly(true)
            .secure(secure)
            // Google에서 돌아오는 최상위 GET에도 실려야 하므로 Strict가 아니라 Lax
            .sameSite("Lax")
            .path(request.getContextPath() + "/login/oauth2/code/")
            .maxAge(maxAge)
            .build()
            .toString());
  }
}
