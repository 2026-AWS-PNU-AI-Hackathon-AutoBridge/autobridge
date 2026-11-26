package io.autobridge.api.common.web;

import io.autobridge.api.common.AuthenticatedUser;
import io.autobridge.api.common.IdempotencyService;
import io.autobridge.api.common.IdempotencyService.StoredResponse;
import jakarta.servlet.http.HttpServletRequest;
import java.util.function.Supplier;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;

/**
 * 쓰기 컨트롤러용 멱등 처리. 요청에서 키(사용자 · Idempotency-Key · 메서드 · 경로)를 만들어 IdempotencyService에 넘기고, 결과를
 * ResponseEntity로 바꾼다. 저장해 둔 4xx를 다시 줄 때는 Problem Content-Type을 붙인다.
 */
@Component
public class IdempotentRequests {
  public static final String HEADER = "Idempotency-Key";
  private final IdempotencyService service;

  public IdempotentRequests(IdempotencyService service) {
    this.service = service;
  }

  public ResponseEntity<Object> run(
      HttpServletRequest request, Object body, Supplier<StoredResponse> work) {
    var key =
        new IdempotencyService.Key(
            AuthenticatedUser.currentUserId(),
            request.getHeader(HEADER),
            request.getMethod(),
            request.getRequestURI());
    return entity(service.run(key, body, work));
  }

  static ResponseEntity<Object> entity(StoredResponse stored) {
    var response = ResponseEntity.status(stored.status());
    if (stored.status() >= 400 && stored.status() < 500)
      response.contentType(ProblemHandler.PROBLEM_JSON);
    if (stored.location() != null) response.header(HttpHeaders.LOCATION, stored.location());
    return response.body(stored.body());
  }
}
