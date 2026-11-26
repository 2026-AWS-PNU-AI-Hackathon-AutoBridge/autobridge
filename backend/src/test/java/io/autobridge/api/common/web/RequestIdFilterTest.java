package io.autobridge.api.common.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class RequestIdFilterTest {
  private final RequestIdFilter filter = new RequestIdFilter();

  @Test
  void echoesValidRequestIdAndClearsMdc() throws Exception {
    String id = UUID.randomUUID().toString();
    var request = new MockHttpServletRequest();
    request.addHeader("X-Request-Id", id);
    var response = new MockHttpServletResponse();

    filter.doFilter(request, response, new MockFilterChain());

    assertEquals(id, request.getAttribute(RequestIdFilter.ATTRIBUTE));
    assertEquals(id, response.getHeader("X-Request-Id"));
    assertNull(MDC.get("requestId"));
  }

  @Test
  void replacesMalformedRequestId() throws Exception {
    var request = new MockHttpServletRequest();
    request.addHeader("X-Request-Id", "invalid");
    var response = new MockHttpServletResponse();

    filter.doFilter(request, response, new MockFilterChain());

    String actual = response.getHeader("X-Request-Id");
    assertNotEquals("invalid", actual);
    assertEquals(
        UUID.fromString(actual).toString(), request.getAttribute(RequestIdFilter.ATTRIBUTE));
  }
}
