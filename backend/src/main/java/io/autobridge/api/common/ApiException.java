package io.autobridge.api.common;

import org.springframework.http.HttpStatus;

/** 계약 Problem(status · code)으로 바뀌는 예외. 원인 예외는 로그에서 추적할 수 있게 cause로 남긴다. */
public class ApiException extends RuntimeException {
  private final ErrorCode code;

  public ApiException(ErrorCode code, String message) {
    this(code, message, null);
  }

  public ApiException(ErrorCode code, String message, Throwable cause) {
    super(message, cause);
    this.code = code;
  }

  public static ApiException invalid(String message) {
    return new ApiException(ErrorCode.VALIDATION_FAILED, message);
  }

  public static ApiException notFound(String message) {
    return new ApiException(ErrorCode.NOT_FOUND, message);
  }

  public static ApiException conflict(String message) {
    return new ApiException(ErrorCode.CONFLICT, message);
  }

  public HttpStatus status() {
    return code.status();
  }

  public ErrorCode errorCode() {
    return code;
  }

  /** 계약 code 글자 (예: "VALIDATION_FAILED"). */
  public String code() {
    return code.name();
  }
}
