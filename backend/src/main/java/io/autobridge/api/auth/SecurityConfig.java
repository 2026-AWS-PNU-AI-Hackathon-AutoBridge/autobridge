package io.autobridge.api.auth;

import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.common.web.ProblemWriter;
import io.autobridge.api.common.web.RateLimitFilter;
import io.autobridge.api.config.AutobridgeProperties;
import jakarta.servlet.Filter;
import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseCookie;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizationRequestRedirectFilter;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.logout.LogoutFilter;
import org.springframework.security.web.savedrequest.NullRequestCache;
import tools.jackson.databind.json.JsonMapper;

/**
 * 인증 · 인가. 서버 세션을 쓰지 않는다(서명 쿠키 AB_SESSION · 로그인 시작 쿠키 AB_OAUTH2). 로그인 전 요청은 리다이렉트하지 않고 401 Problem
 * — 화면이 /login으로 보낸다. 관리자 전용은 B3 · E4 · F4.
 */
@Configuration
public class SecurityConfig {
  private static final Logger log = LoggerFactory.getLogger(SecurityConfig.class);

  @Bean
  Clock clock() {
    return Clock.systemUTC();
  }

  /** 로그인 허용 목록 (admin-emails · allowed-emails · allowed-domains). */
  @Bean
  AccessPolicy accessPolicy(AutobridgeProperties properties) {
    return new AccessPolicy(
        properties.adminEmails(), properties.allowedEmails(), properties.allowedDomains());
  }

  @Bean
  SessionFilter sessionFilter(
      SessionCodec codec,
      AccessPolicy policy,
      UserRepository users,
      AutobridgeProperties properties,
      Clock clock) {
    return new SessionFilter(codec, policy, users, properties.googleAuth(), clock);
  }

  @Bean
  RateLimitFilter rateLimitFilter(
      ProblemWriter problems, Clock clock, AutobridgeProperties properties) {
    return new RateLimitFilter(problems, properties.rateLimit(), clock);
  }

  // 두 필터는 보안 체인 안에서만 돈다 — Boot가 서블릿 필터로 한 번 더 등록하지 않게 끈다
  @Bean
  FilterRegistrationBean<SessionFilter> sessionFilterRegistration(SessionFilter filter) {
    return disabled(filter);
  }

  @Bean
  FilterRegistrationBean<RateLimitFilter> rateLimitFilterRegistration(RateLimitFilter filter) {
    return disabled(filter);
  }

  private static <T extends Filter> FilterRegistrationBean<T> disabled(T filter) {
    var registration = new FilterRegistrationBean<>(filter);
    registration.setEnabled(false);
    return registration;
  }

  @Bean
  SecurityFilterChain security(
      HttpSecurity http,
      SessionFilter sessions,
      RateLimitFilter rateLimit,
      SessionCodec codec,
      AccessPolicy policy,
      UserRepository users,
      ProblemWriter problems,
      JsonMapper json,
      AutobridgeProperties properties)
      throws Exception {
    boolean google = properties.googleAuth();
    boolean limited = properties.rateLimit().enabled();
    http.sessionManagement(s ->
        s.sessionCreationPolicy(SessionCreationPolicy.STATELESS)
            .sessionAuthenticationStrategy((authentication, request, response) -> {}));
    // 401 응답 전에 요청을 HttpSession에 저장하지 않게
    http.requestCache(c -> c.requestCache(new NullRequestCache()));
    http.csrf(AbstractHttpConfigurer::disable); // CsrfCookieFilter가 맡음
    // 세션 확인 → 요청 수 제한(사용자 ID를 키로) → 로그인 시작(제한 대상)
    http.addFilterBefore(sessions, LogoutFilter.class);
    if (limited) http.addFilterBefore(rateLimit, OAuth2AuthorizationRequestRedirectFilter.class);
    http.authorizeHttpRequests(a ->
        a.requestMatchers("/actuator/health/**", "/oauth2/**", "/login/**", "/error")
            .permitAll()
            .requestMatchers("/v1/auth/dev-login")
            .access((authentication, context) -> new AuthorizationDecision(!google))
            .requestMatchers(
                HttpMethod.POST,
                "/v1/jobs/*/approve",
                "/v1/control-requests/*/decision",
                "/v1/devices")
            .hasAuthority(Role.ADMIN.authority())
            .anyRequest()
            .authenticated());
    http.exceptionHandling(e ->
        e.authenticationEntryPoint((request, response, error) ->
                problems.write(request, response, ErrorCode.UNAUTHENTICATED, "로그인이 필요합니다."))
            .accessDeniedHandler((request, response, error) ->
                problems.write(request, response, ErrorCode.FORBIDDEN, "관리자만 할 수 있습니다.")));
    if (google) {
      http.oauth2Login(o ->
          o.authorizationEndpoint(a ->
                  a.authorizationRequestRepository(
                      new CookieAuthorizationRequestRepository(codec, json, true)))
              .successHandler((request, response, authentication) -> {
                OidcUser user = (OidcUser) authentication.getPrincipal();
                if (!Boolean.TRUE.equals(user.getEmailVerified())) {
                  response.sendRedirect("/login?error=email_unverified");
                  return;
                }
                Role role = policy.roleFor(user.getEmail());
                if (role == null) {
                  log.info("허용 목록 밖의 로그인 거절");
                  response.sendRedirect("/login?error=not_allowed");
                  return;
                }
                var account =
                    users.findOrCreate(
                        user.getSubject(),
                        user.getEmail(),
                        user.getFullName(),
                        user.getPicture(),
                        role);
                String token =
                    codec.issue(
                        account.userId(),
                        role,
                        user.getEmail(),
                        user.getSubject(),
                        account.sessionVersion());
                response.addHeader(
                    "Set-Cookie",
                    ResponseCookie.from("AB_SESSION", token)
                        .httpOnly(true)
                        .secure(true)
                        .sameSite("Lax")
                        .path("/")
                        .maxAge(SessionCodec.LIFETIME)
                        .build()
                        .toString());
                response.sendRedirect("/");
              })
              .failureHandler((request, response, error) -> {
                log.warn("Google 로그인 실패: {}", error.getMessage());
                response.sendRedirect("/login?error=login_failed");
              }));
    }
    return http.build();
  }
}
