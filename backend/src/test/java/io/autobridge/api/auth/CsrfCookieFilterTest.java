package io.autobridge.api.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.common.web.ProblemWriter;
import io.autobridge.api.support.TestJson;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class CsrfCookieFilterTest {
  private final CsrfCookieFilter filter =
      new CsrfCookieFilter(false, new ProblemWriter(TestJson.JSON));

  @Test
  void rejectsWriteWithoutMatchingHeader() throws Exception {
    var request = new MockHttpServletRequest("POST", "/api/v1/auth/logout");
    request.setCookies(new Cookie("XSRF-TOKEN", "known-token"));
    var response = new MockHttpServletResponse();

    filter.doFilter(request, response, new MockFilterChain());

    assertEquals(403, response.getStatus());
    assertTrue(response.getContentAsString().contains("\"code\":\"FORBIDDEN\""));
  }

  @Test
  void acceptsWriteWithMatchingHeader() throws Exception {
    var request = new MockHttpServletRequest("POST", "/api/v1/auth/logout");
    request.setCookies(new Cookie("XSRF-TOKEN", "known-token"));
    request.addHeader("X-XSRF-TOKEN", "known-token");
    var response = new MockHttpServletResponse();

    filter.doFilter(request, response, new MockFilterChain());

    assertEquals(200, response.getStatus());
  }

  @Test
  void issuesTokenCookieReadableFromEveryScreenPath() throws Exception {
    var request = new MockHttpServletRequest("GET", "/api/v1/me");
    var response = new MockHttpServletResponse();

    filter.doFilter(request, response, new MockFilterChain());

    // 화면 JS가 /login · /request 같은 쪽에서도 document.cookie로 읽어야 하므로 Path=/
    var cookie = response.getHeader("Set-Cookie");
    assertTrue(cookie.startsWith("XSRF-TOKEN="), cookie);
    assertTrue(cookie.contains("Path=/;"), cookie);
  }
}
