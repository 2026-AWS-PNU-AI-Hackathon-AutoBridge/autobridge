package io.autobridge.api.common.web;

import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.config.AutobridgeProperties;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * 공개 입구(Caddy)를 거친 요청만 받는다. 입구가 붙이는 X-Edge-Secret이 맞지 않으면 403 — CloudFront 기본 주소로 바로 오는 요청을 막는다.
 * 비밀이 맞을 때만 입구가 넣은 X-Client-IP를 요청자 IP로 믿는다(요청 수 제한 키). ALB 상태 확인(/actuator)은 입구를 거치지 않으므로 뺀다. 비밀이
 * 비어 있으면(로컬) 검사하지 않는다.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 1)
public class EdgeSecretFilter extends OncePerRequestFilter {
  static final String HEADER = "X-Edge-Secret";
  private final byte[] secret;
  private final ProblemWriter problems;

  public EdgeSecretFilter(AutobridgeProperties properties, ProblemWriter problems) {
    this.secret = properties.edgeSecret().getBytes(StandardCharsets.UTF_8);
    this.problems = problems;
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    String presented = request.getHeader(HEADER);
    boolean trusted =
        secret.length > 0
            && presented != null
            && MessageDigest.isEqual(secret, presented.getBytes(StandardCharsets.UTF_8));
    String path = request.getRequestURI().substring(request.getContextPath().length());
    if (secret.length > 0 && !trusted && !path.startsWith("/actuator/")) {
      problems.write(request, response, ErrorCode.FORBIDDEN, "Requests must use the public URL");
      return;
    }
    String forwarded = request.getHeader("X-Client-IP");
    request.setAttribute(
        ClientIp.ATTRIBUTE,
        trusted && forwarded != null && !forwarded.isBlank()
            ? forwarded.strip()
            : request.getRemoteAddr());
    chain.doFilter(request, response);
  }
}
