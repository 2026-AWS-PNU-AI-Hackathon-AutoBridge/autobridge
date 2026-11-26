package io.autobridge.api.common.web;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.common.Problem;
import jakarta.servlet.http.HttpServletRequest;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.ServletWebRequest;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;
import tools.jackson.databind.DatabindException;
import tools.jackson.databind.exc.MismatchedInputException;

/**
 * 모든 오류를 계약 Problem(code · requestId 포함)으로 낸다. 프레임워크 오류(잘못된 JSON · 요청 값 검증 · 없는 경로 · 메서드 · 미디어 타입)도
 * 부모 클래스를 거쳐 같은 모양이 된다. 요청 값 오류는 detail에 틀린 칸의 경로를 적는다(예: {@code connection.pollMs is invalid}).
 */
@RestControllerAdvice
public class ProblemHandler extends ResponseEntityExceptionHandler {
  public static final MediaType PROBLEM_JSON = MediaType.parseMediaType("application/problem+json");
  private static final Logger log = LoggerFactory.getLogger(ProblemHandler.class);

  @ExceptionHandler(ApiException.class)
  public ResponseEntity<Problem> api(ApiException error, HttpServletRequest request) {
    // 500은 우리 쪽 결함, 502 · 504는 바깥(ai-api · AWS) 장애라 수준을 나눈다
    if (error.status() == HttpStatus.INTERNAL_SERVER_ERROR)
      log.error("{} {} → {}", request.getMethod(), request.getRequestURI(), error.code(), error);
    else if (error.status().is5xxServerError())
      log.warn("{} {} → {}", request.getMethod(), request.getRequestURI(), error.code(), error);
    return response(problem(error.errorCode(), error.getMessage(), request));
  }

  @ExceptionHandler(IllegalArgumentException.class)
  public ResponseEntity<Problem> invalid(
      IllegalArgumentException error, HttpServletRequest request) {
    return response(problem(ErrorCode.VALIDATION_FAILED, error.getMessage(), request));
  }

  @ExceptionHandler(Exception.class)
  public ResponseEntity<Problem> unexpected(Exception error, HttpServletRequest request) {
    log.error("unhandled {} {}", request.getMethod(), request.getRequestURI(), error);
    return response(problem(ErrorCode.INTERNAL, "Request processing failed", request));
  }

  @Override
  protected ResponseEntity<Object> handleExceptionInternal(
      Exception error,
      Object body,
      HttpHeaders headers,
      HttpStatusCode statusCode,
      WebRequest webRequest) {
    var request = ((ServletWebRequest) webRequest).getRequest();
    HttpStatus status = HttpStatus.resolve(statusCode.value());
    if (status == null) status = HttpStatus.INTERNAL_SERVER_ERROR;
    if (status.is5xxServerError())
      log.error("{} {} → {}", request.getMethod(), request.getRequestURI(), status.value(), error);
    var problem =
        Problem.of(
            status,
            ErrorCode.forStatus(status),
            detail(error, status),
            request.getRequestURI(),
            requestId(request));
    var result = new HttpHeaders();
    result.addAll(headers);
    result.setContentType(PROBLEM_JSON);
    return new ResponseEntity<>(problem, result, status);
  }

  /** 요청 값 오류는 어느 칸이 틀렸는지 적는다. */
  static String detail(Exception error, HttpStatus status) {
    if (error instanceof MethodArgumentNotValidException invalid)
      return invalid.getBindingResult().getFieldErrors().stream()
          .map(ProblemHandler::describe)
          .sorted()
          .collect(Collectors.joining("; "));
    if (error instanceof HttpMessageNotReadableException unreadable) {
      if (unreadable.getCause() instanceof MismatchedInputException mismatch
          && !mismatch.getPath().isEmpty()) return path(mismatch) + " is invalid";
      if (unreadable.getCause() instanceof DatabindException databind
          && !databind.getPath().isEmpty()) return path(databind) + " is invalid";
      return "Request body is not valid JSON";
    }
    return status.getReasonPhrase();
  }

  private static String describe(FieldError field) {
    return field.getField() + " " + field.getDefaultMessage();
  }

  private static String path(DatabindException error) {
    var path = new StringBuilder();
    for (var reference : error.getPath()) {
      if (reference.getPropertyName() != null) {
        if (!path.isEmpty()) path.append('.');
        path.append(reference.getPropertyName());
      } else if (reference.getIndex() >= 0)
        path.append('[').append(reference.getIndex()).append(']');
    }
    return path.toString();
  }

  static Problem problem(ErrorCode code, String detail, HttpServletRequest request) {
    return Problem.of(code, detail, request.getRequestURI(), requestId(request));
  }

  static String requestId(HttpServletRequest request) {
    return request.getAttribute(RequestIdFilter.ATTRIBUTE) instanceof String id ? id : null;
  }

  /** Problem → 응답 (Content-Type application/problem+json, 진행 중이면 Retry-After). */
  public static ResponseEntity<Problem> response(Problem problem) {
    var response = ResponseEntity.status(problem.status()).contentType(PROBLEM_JSON);
    if (problem.retryLater()) response.header("Retry-After", "1");
    return response.body(problem);
  }
}
