package io.autobridge.api.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

import io.autobridge.api.support.TestJson;
import jakarta.servlet.http.Cookie;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationRequest;

class SessionAccessTest {
  private final SessionCodec codec =
      new SessionCodec("local-dev-session-key-at-least-32-characters", TestJson.JSON);

  @Test
  void accessPolicyUsesAdminThenEmailThenDomain() {
    var policy = new AccessPolicy("Boss@Example.com", " , ", ",partner.example, @team.example ,");
    assertEquals(Role.ADMIN, policy.roleFor("boss@example.com"));
    assertEquals(Role.MEMBER, policy.roleFor("a@partner.example"));
    assertEquals(Role.MEMBER, policy.roleFor("b@TEAM.example"));
    assertNull(policy.roleFor("c@evil.example"));
    assertNull(policy.roleFor("c@sub.partner.example")); // 하위 도메인은 따로 적어야 함
    assertNull(policy.roleFor(null));
    // 허용 목록이 비면(SSM 기본값 ",") 관리자만
    var adminsOnly = new AccessPolicy("boss@example.com", ",", ",");
    assertNull(adminsOnly.roleFor("someone@example.com"));
    assertEquals(Set.of(), AccessPolicy.parse(","));
  }

  private SessionCodec.SessionUser authenticate(SessionFilter filter, String token)
      throws Exception {
    var request = new MockHttpServletRequest("GET", "/api/v1/me");
    request.setCookies(new Cookie("AB_SESSION", token));
    var seen = new AtomicReference<SessionCodec.SessionUser>();
    filter.doFilter(
        request,
        new MockHttpServletResponse(),
        (req, res) -> {
          var auth = SecurityContextHolder.getContext().getAuthentication();
          seen.set(auth == null ? null : (SessionCodec.SessionUser) auth.getPrincipal());
        });
    return seen.get();
  }

  @Test
  void googleSessionFollowsCurrentAllowListAndSessionVersion() throws Exception {
    var users = Mockito.mock(UserRepository.class);
    Mockito.when(users.sessionVersion("sub-1")).thenReturn(2L);
    var now = new AtomicReference<>(Instant.parse("2026-11-23T00:00:00Z"));
    Clock clock =
        new Clock() {
          public java.time.ZoneId getZone() {
            return ZoneOffset.UTC;
          }

          public Clock withZone(java.time.ZoneId zone) {
            return this;
          }

          public Instant instant() {
            return now.get();
          }
        };
    String token = codec.issue("usr_1", Role.ADMIN, "a@partner.example", "sub-1", 2);

    var member =
        new SessionFilter(codec, new AccessPolicy("", "", "partner.example"), users, true, clock);
    var user = authenticate(member, token);
    assertNotNull(user);
    assertEquals(Role.MEMBER, user.role()); // 토큰에 박힌 admin이 아니라 지금 목록으로

    var removed = new SessionFilter(codec, new AccessPolicy("", "", ""), users, true, clock);
    assertNull(authenticate(removed, token));

    // 로그아웃으로 버전이 오르면 캐시가 끝난 뒤 다른 작업에서도 막힘
    Mockito.when(users.sessionVersion("sub-1")).thenReturn(3L);
    assertNotNull(authenticate(member, token)); // 캐시 안
    now.set(now.get().plus(SessionFilter.VERSION_CACHE).plus(Duration.ofSeconds(1)));
    assertNull(authenticate(member, token));
  }

  @Test
  void devSessionIsRejectedInGoogleMode() throws Exception {
    var users = Mockito.mock(UserRepository.class);
    String dev = codec.issue("usr_dev", Role.ADMIN);
    var google =
        new SessionFilter(codec, new AccessPolicy("", "", ""), users, true, Clock.systemUTC());
    assertNull(authenticate(google, dev));
    var local =
        new SessionFilter(codec, new AccessPolicy("", "", ""), users, false, Clock.systemUTC());
    assertEquals(Role.ADMIN, authenticate(local, dev).role());
  }

  @Test
  void authorizationRequestRoundTripsThroughSignedCookie() {
    var repository = new CookieAuthorizationRequestRepository(codec, TestJson.JSON, true);
    var original =
        OAuth2AuthorizationRequest.authorizationCode()
            .authorizationUri("https://accounts.google.com/o/oauth2/v2/auth")
            .clientId("client")
            .redirectUri("https://autobridge.example/api/login/oauth2/code/google")
            .scopes(Set.of("openid", "email"))
            .state("state-1")
            .additionalParameters(Map.of("nonce", "hashed"))
            .attributes(Map.of("registration_id", "google", "nonce", "raw"))
            .build();
    var start = new MockHttpServletRequest("GET", "/api/oauth2/authorization/google");
    start.setContextPath("/api");
    var response = new MockHttpServletResponse();
    repository.saveAuthorizationRequest(original, start, response);
    var cookie = response.getCookie(CookieAuthorizationRequestRepository.COOKIE);
    assertNotNull(cookie);
    assertEquals("/api/login/oauth2/code/", cookie.getPath());

    var callback = new MockHttpServletRequest("GET", "/api/login/oauth2/code/google");
    callback.setCookies(new Cookie(cookie.getName(), cookie.getValue()));
    callback.setParameter("state", "state-1");
    var loaded = repository.removeAuthorizationRequest(callback, new MockHttpServletResponse());
    assertEquals("client", loaded.getClientId());
    assertEquals("raw", loaded.getAttributes().get("nonce"));
    assertEquals(original.getAuthorizationRequestUri(), loaded.getAuthorizationRequestUri());

    // state가 다르거나 쿠키를 고치면 없음
    callback.setParameter("state", "other");
    assertNull(repository.loadAuthorizationRequest(callback));
    var tampered = new MockHttpServletRequest("GET", "/api/login/oauth2/code/google");
    tampered.setCookies(new Cookie(cookie.getName(), "x" + cookie.getValue()));
    tampered.setParameter("state", "state-1");
    assertNull(repository.loadAuthorizationRequest(tampered));
  }

  @Test
  void filterChainSeesNoUserWithoutCookie() throws Exception {
    var filter =
        new SessionFilter(
            codec,
            new AccessPolicy("", "", ""),
            Mockito.mock(UserRepository.class),
            true,
            Clock.systemUTC());
    var chain = new MockFilterChain();
    filter.doFilter(new MockHttpServletRequest(), new MockHttpServletResponse(), chain);
    assertNotNull(chain.getRequest());
  }
}
