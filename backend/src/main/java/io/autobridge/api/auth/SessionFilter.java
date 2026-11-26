package io.autobridge.api.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * AB_SESSION 쿠키 → 인증. Google 세션은 요청마다 지금 허용 목록으로 역할을 다시 정하고(목록에서 빠지면 바로 401), 로그아웃으로 올라간
 * sessionVersion과 다르면 받지 않는다. 버전은 잠깐(VERSION_CACHE) 기억해 요청마다 DB를 읽지 않는다.
 *
 * <p>보안 체인 안에서만 쓴다 — 서블릿 필터로 자동 등록되지 않게 Bean으로 만들지 않는다.
 */
public class SessionFilter extends OncePerRequestFilter {
  static final Duration VERSION_CACHE = Duration.ofSeconds(30);
  private static final Logger log = LoggerFactory.getLogger(SessionFilter.class);
  private final SessionCodec codec;
  private final AccessPolicy policy;
  private final UserRepository users;
  private final boolean google;
  private final Clock clock;
  private final Map<String, Cached> versions = new ConcurrentHashMap<>();

  public SessionFilter(
      SessionCodec codec, AccessPolicy policy, UserRepository users, boolean google, Clock clock) {
    this.codec = codec;
    this.policy = policy;
    this.users = users;
    this.google = google;
    this.clock = clock;
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    SessionCodec.SessionUser user = authenticate(request);
    if (user != null)
      SecurityContextHolder.getContext()
          .setAuthentication(
              new UsernamePasswordAuthenticationToken(
                  user, null, List.of(new SimpleGrantedAuthority(user.role().authority()))));
    try {
      chain.doFilter(request, response);
    } finally {
      SecurityContextHolder.clearContext();
    }
  }

  private SessionCodec.SessionUser authenticate(HttpServletRequest request) {
    if (request.getCookies() == null) return null;
    for (Cookie cookie : request.getCookies()) {
      if (!"AB_SESSION".equals(cookie.getName())) continue;
      SessionCodec.SessionUser user = codec.verify(cookie.getValue());
      if (user == null) return null;
      if (user.sub() == null) return google ? null : user; // 개발용 로그인 세션은 dev 모드에서만
      Role role = policy.roleFor(user.email());
      if (role == null || !current(user)) return null;
      return user.withRole(role);
    }
    return null;
  }

  /** 세션의 sessionVersion이 계정의 지금 값과 같은지. 저장소를 못 읽으면 마지막으로 읽은 값으로 판단한다. */
  private boolean current(SessionCodec.SessionUser user) {
    Instant now = clock.instant();
    Cached cached = versions.get(user.sub());
    if (cached == null || cached.readAt().plus(VERSION_CACHE).isBefore(now)) {
      try {
        cached = new Cached(users.sessionVersion(user.sub()), now);
        versions.put(user.sub(), cached);
      } catch (RuntimeException unavailable) {
        log.warn("sessionVersion을 읽지 못함", unavailable);
        if (cached == null) return false;
      }
    }
    return cached.version() == user.version();
  }

  /** 로그아웃 직후 같은 작업에서는 캐시를 기다리지 않고 바로 막는다. */
  void remember(String sub, long version) {
    versions.put(sub, new Cached(version, clock.instant()));
  }

  private record Cached(long version, Instant readAt) {}
}
