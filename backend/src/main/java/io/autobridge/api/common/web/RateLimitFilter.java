package io.autobridge.api.common.web;

import io.autobridge.api.common.AuthenticatedUser;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.common.RateLimiter;
import io.autobridge.api.config.AutobridgeProperties;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * 요청 수 제한 → 429 RATE_LIMITED + Retry-After. 쓰기 전체, AI를 부르는 API(더 낮게 · 하루 한도 따로), 로그인(IP 기준)에 건다. 읽기
 * · 상태 확인은 제한하지 않는다. 보안 체인 안에서 세션 확인 뒤에 돈다(사용자 ID를 키로 쓰려고).
 */
public class RateLimitFilter extends OncePerRequestFilter {
  /** POST로 AI(Bedrock)를 부르는 경로: A2 · A3 · A4 · E1 · E6 · C5. */
  static final List<Pattern> AI_PATHS =
      List.of(
          Pattern.compile("/v1/requests/interpret"),
          Pattern.compile("/v1/voice"),
          Pattern.compile("/v1/jobs"),
          Pattern.compile("/v1/chat"),
          Pattern.compile("/v1/devices/[^/]+/diagnosis"),
          Pattern.compile("/v1/devices/[^/]+/faults"));

  private static final Pattern LOGIN =
      Pattern.compile("/oauth2/authorization/.*|/login/oauth2/code/.*|/v1/auth/dev-login");

  private final ProblemWriter problems;
  private final RateLimiter write;
  private final RateLimiter aiMinute;
  private final RateLimiter aiDay;
  private final RateLimiter login;

  public RateLimitFilter(
      ProblemWriter problems, AutobridgeProperties.RateLimit settings, Clock clock) {
    this.problems = problems;
    this.write = new RateLimiter(settings.writePerMinute(), Duration.ofMinutes(1), clock);
    this.aiMinute = new RateLimiter(settings.aiPerMinute(), Duration.ofMinutes(1), clock);
    this.aiDay = new RateLimiter(settings.aiPerDay(), Duration.ofDays(1), clock);
    this.login = new RateLimiter(settings.loginPerMinute(), Duration.ofMinutes(1), clock);
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    String path = request.getRequestURI().substring(request.getContextPath().length());
    String method = request.getMethod();
    Duration wait = Duration.ZERO;
    if (LOGIN.matcher(path).matches()) {
      wait = login.acquire("ip:" + ClientIp.of(request));
    } else if (!List.of("GET", "HEAD", "OPTIONS").contains(method) && path.startsWith("/v1/")) {
      String key = key(request);
      if ("POST".equals(method) && AI_PATHS.stream().anyMatch(p -> p.matcher(path).matches())) {
        wait = aiMinute.acquire(key);
        if (wait.isZero()) wait = aiDay.acquire(key);
      }
      if (wait.isZero()) wait = write.acquire(key);
    }
    if (!wait.isZero()) {
      response.setHeader("Retry-After", Long.toString(Math.max(1, (wait.toMillis() + 999) / 1000)));
      problems.write(request, response, ErrorCode.RATE_LIMITED, "Too many requests");
      return;
    }
    chain.doFilter(request, response);
  }

  private static String key(HttpServletRequest request) {
    String userId = AuthenticatedUser.currentUserId();
    return userId != null ? "user:" + userId : "ip:" + ClientIp.of(request);
  }
}
