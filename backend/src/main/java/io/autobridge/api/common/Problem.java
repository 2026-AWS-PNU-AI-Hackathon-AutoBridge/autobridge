package io.autobridge.api.common;

import java.util.Locale;
import org.springframework.http.HttpStatus;

/**
 * 계약 Problem (RFC 9457 + code · requestId). 웹 계층(ProblemHandler · ProblemWriter)과 작업 시작 실패
 * 기록(jobs.error)이 같은 모양을 쓴다.
 */
public record Problem(
    String type,
    String title,
    int status,
    String detail,
    String instance,
    String code,
    String requestId) {

  /** 결과가 아직 없는 멱등 키에 붙는 설명. 이 문구일 때만 Retry-After를 준다. */
  public static final String IN_PROGRESS = "The original request is in progress";

  public static Problem of(ErrorCode code, String detail, String instance, String requestId) {
    return of(code.status(), code, detail, instance, requestId);
  }

  /** 프레임워크 오류처럼 HTTP 상태가 code의 기본 상태와 다를 때 (예: 405 · 415 → VALIDATION_FAILED). */
  public static Problem of(
      HttpStatus status, ErrorCode code, String detail, String instance, String requestId) {
    return new Problem(
        "https://autobridge.dev/problems/" + code.name().toLowerCase(Locale.ROOT).replace('_', '-'),
        title(status),
        status.value(),
        detail,
        instance,
        code.name(),
        requestId);
  }

  /** 지금 요청(MDC의 요청 ID · 경로)으로 만든 Problem. */
  public static Problem current(ErrorCode code, String detail) {
    return of(code, detail, RequestContext.path(), RequestContext.requestId());
  }

  /** 클라이언트가 잠시 뒤 같은 요청을 다시 보내면 되는 경우 (Retry-After: 1). */
  public boolean retryLater() {
    return ErrorCode.CONFLICT.name().equals(code) && IN_PROGRESS.equals(detail);
  }

  private static String title(HttpStatus status) {
    return switch (status) {
      case BAD_REQUEST -> "요청 값이 올바르지 않습니다.";
      case UNAUTHORIZED -> "로그인이 필요합니다.";
      case FORBIDDEN -> "접근 권한이 없습니다.";
      case NOT_FOUND -> "대상을 찾을 수 없습니다.";
      case CONFLICT -> "현재 상태와 요청이 충돌합니다.";
      case TOO_MANY_REQUESTS -> "요청이 너무 많습니다.";
      default -> "요청을 처리할 수 없습니다.";
    };
  }
}
