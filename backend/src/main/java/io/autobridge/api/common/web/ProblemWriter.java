package io.autobridge.api.common.web;

import io.autobridge.api.common.ErrorCode;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/** 컨트롤러 밖(필터 · 보안 처리기)에서 계약 Problem을 직접 쓴다. */
@Component
public class ProblemWriter {
  private final JsonMapper json;

  public ProblemWriter(JsonMapper json) {
    this.json = json;
  }

  public void write(
      HttpServletRequest request, HttpServletResponse response, ErrorCode code, String detail)
      throws IOException {
    var problem = ProblemHandler.problem(code, detail, request);
    response.setStatus(problem.status());
    response.setContentType(ProblemHandler.PROBLEM_JSON.toString());
    response.setCharacterEncoding("UTF-8");
    if (problem.retryLater()) response.addHeader("Retry-After", "1");
    json.writeValue(response.getWriter(), problem);
  }
}
