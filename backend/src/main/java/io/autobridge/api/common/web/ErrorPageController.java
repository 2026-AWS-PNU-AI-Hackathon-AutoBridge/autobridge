package io.autobridge.api.common.web;

import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.common.Problem;
import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.webmvc.error.ErrorController;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 컨트롤러에 닿기 전에 서블릿 컨테이너가 낸 오류(필터 예외 · sendError)도 Boot 기본 오류 JSON 대신 계약 Problem으로 답한다. instance는 원래
 * 요청 경로.
 */
@RestController
public class ErrorPageController implements ErrorController {
  @RequestMapping("/error")
  public ResponseEntity<Problem> error(HttpServletRequest request) {
    Object code = request.getAttribute(RequestDispatcher.ERROR_STATUS_CODE);
    HttpStatus status =
        code instanceof Integer value && HttpStatus.resolve(value) != null
            ? HttpStatus.valueOf(value)
            : HttpStatus.INTERNAL_SERVER_ERROR;
    String instance =
        request.getAttribute(RequestDispatcher.ERROR_REQUEST_URI) instanceof String uri
            ? uri
            : request.getRequestURI();
    return ProblemHandler.response(
        Problem.of(
            status,
            ErrorCode.forStatus(status),
            status.getReasonPhrase(),
            instance,
            ProblemHandler.requestId(request)));
  }
}
