package io.autobridge.api.testrun;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 시험 결과 요약(D1) · 정기 시험 추이(D2). */
@RestController
@RequestMapping("/v1/tests")
public class TestRunController {
  private final TestRunService tests;

  public TestRunController(TestRunService tests) {
    this.tests = tests;
  }

  @GetMapping("/summary")
  public TestRunService.TestSummary summary(@RequestParam(required = false) String scope) {
    return tests.summary(scope);
  }

  @GetMapping("/regression")
  public TestRunService.Regression regression(@RequestParam(required = false) String range) {
    return tests.regression(range);
  }
}
