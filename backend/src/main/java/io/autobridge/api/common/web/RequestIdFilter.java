package io.autobridge.api.common.web;

import io.autobridge.api.common.RequestContext;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Order(org.springframework.core.Ordered.HIGHEST_PRECEDENCE)
/** 요청 ID: 받은 X-Request-Id가 UUID면 그 값, 아니면 새 UUID. 응답 헤더 · 요청 속성 · MDC(로그 · RequestContext)에 둔다. */
public class RequestIdFilter extends OncePerRequestFilter {
  private static final Logger log = LoggerFactory.getLogger(RequestIdFilter.class);
  public static final String ATTRIBUTE = "autobridge.requestId";

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    String candidate = request.getHeader("X-Request-Id");
    String requestId = UUID.randomUUID().toString();
    if (candidate != null)
      try {
        requestId = UUID.fromString(candidate).toString();
      } catch (IllegalArgumentException malformed) {
        log.debug("UUID가 아닌 X-Request-Id를 버리고 새로 만듦");
      }
    request.setAttribute(ATTRIBUTE, requestId);
    response.setHeader("X-Request-Id", requestId);
    MDC.put(RequestContext.MDC_KEY, requestId);
    MDC.put(RequestContext.PATH_KEY, request.getRequestURI());
    try {
      chain.doFilter(request, response);
    } finally {
      MDC.remove(RequestContext.MDC_KEY);
      MDC.remove(RequestContext.PATH_KEY);
    }
  }
}
