package io.autobridge.api.common;

import org.springframework.http.HttpStatus;

/**
 * 계약 {@code Problem.code}의 값과 그 code가 쓰는 HTTP 상태. 값은 openapi.public.json {@code Problem.code}의
 * enum과 같다 (RequestTypesContractTest가 확인한다).
 */
public enum ErrorCode {
  VALIDATION_FAILED(HttpStatus.BAD_REQUEST),
  NOT_FOUND(HttpStatus.NOT_FOUND),
  CONFLICT(HttpStatus.CONFLICT),
  REVIEW_NOT_DONE(HttpStatus.CONFLICT),
  UNAUTHENTICATED(HttpStatus.UNAUTHORIZED),
  FORBIDDEN(HttpStatus.FORBIDDEN),
  NOT_APPROVED(HttpStatus.FORBIDDEN),
  COMMAND_NOT_ALLOWED(HttpStatus.FORBIDDEN),
  DEVICE_OFFLINE(HttpStatus.CONFLICT),
  IDEMPOTENCY_CONFLICT(HttpStatus.CONFLICT),
  RATE_LIMITED(HttpStatus.TOO_MANY_REQUESTS),
  UPSTREAM_AI_FAILED(HttpStatus.BAD_GATEWAY),
  UPSTREAM_TIMEOUT(HttpStatus.GATEWAY_TIMEOUT),
  INTERNAL(HttpStatus.INTERNAL_SERVER_ERROR);

  private final HttpStatus status;

  ErrorCode(HttpStatus status) {
    this.status = status;
  }

  public HttpStatus status() {
    return status;
  }

  /** 프레임워크가 정한 HTTP 상태(잘못된 JSON · 없는 경로 · 메서드 …)에 맞는 code. */
  public static ErrorCode forStatus(HttpStatus status) {
    return switch (status) {
      case UNAUTHORIZED -> UNAUTHENTICATED;
      case FORBIDDEN -> FORBIDDEN;
      case NOT_FOUND -> NOT_FOUND;
      case CONFLICT -> CONFLICT;
      case TOO_MANY_REQUESTS -> RATE_LIMITED;
      default -> status.is4xxClientError() ? VALIDATION_FAILED : INTERNAL;
    };
  }
}
