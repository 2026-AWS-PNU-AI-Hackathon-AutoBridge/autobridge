package io.autobridge.api.auth;

import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.common.web.ProblemWriter;
import io.autobridge.api.config.AutobridgeProperties;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * double-submit CSRF: 모든 응답에서 XSRF-TOKEN 쿠키를 바로 주고, GET · HEAD · OPTIONS 밖의 요청은 같은 값의 X-XSRF-TOKEN
 * 헤더를 요구한다. 인증보다 먼저 돌므로 토큰이 없으면 로그인 여부와 상관없이 403 FORBIDDEN이다.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 2)
public class CsrfCookieFilter extends OncePerRequestFilter {
  private final boolean secure;
  private final ProblemWriter problems;

  @Autowired
  public CsrfCookieFilter(AutobridgeProperties properties, ProblemWriter problems) {
    this(properties.googleAuth(), problems);
  }

  CsrfCookieFilter(boolean secure, ProblemWriter problems) {
    this.secure = secure;
    this.problems = problems;
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    String cookieToken = null;
    if (request.getCookies() != null)
      for (Cookie cookie : request.getCookies())
        if ("XSRF-TOKEN".equals(cookie.getName())) cookieToken = cookie.getValue();
    if (cookieToken == null || cookieToken.isBlank()) {
      cookieToken = UUID.randomUUID().toString();
      response.addHeader(
          "Set-Cookie",
          ResponseCookie.from("XSRF-TOKEN", cookieToken)
              .httpOnly(false)
              .secure(secure)
              .sameSite("Lax")
              // 화면 JS가 어느 주소(/login · /request …)에서든 읽어야 하므로 Path=/
              .path("/")
              .build()
              .toString());
    }
    String method = request.getMethod();
    if (!method.equals("GET") && !method.equals("HEAD") && !method.equals("OPTIONS")) {
      String headerToken = request.getHeader("X-XSRF-TOKEN");
      if (headerToken == null
          || !MessageDigest.isEqual(
              cookieToken.getBytes(StandardCharsets.UTF_8),
              headerToken.getBytes(StandardCharsets.UTF_8))) {
        problems.write(request, response, ErrorCode.FORBIDDEN, "Invalid CSRF token");
        return;
      }
    }
    chain.doFilter(request, response);
  }
}
