package io.autobridge.api.testrun;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

class TestRunServiceTest {
  private final TestsRepository repository = Mockito.mock(TestsRepository.class);
  private final TestRunService service = new TestRunService(repository, TestProps.props());

  @Test
  void summaryIsUnmeasuredWhenTableIsEmpty() {
    Mockito.when(repository.metrics("all")).thenReturn(List.of());

    var summary = service.summary(null);

    assertEquals("all", summary.scope());
    assertFalse(summary.measured());
    assertEquals(420, summary.accuracy().path("cells").asInt());
    assertTrue(summary.series().isNull());
  }

  @Test
  void summaryPutsEachStoredMetricAndIgnoresOthers() {
    String jobId = "job_01JD3T0A2B3C4D5E6F7G8H9J0K";
    var accuracy = TestJson.tree("{'value': 0.97, 'rows': 35, 'cells': 245}");
    Mockito.when(repository.metrics(jobId))
        .thenReturn(
            List.of(
                TestJson.tree("{'scope': '" + jobId + "', 'metric': 'measured', 'measured': true}"),
                TestJson.tree(
                    "{'scope': '"
                        + jobId
                        + "', 'metric': 'accuracy', 'accuracy': "
                        + accuracy
                        + "}"),
                TestJson.tree("{'scope': '" + jobId + "', 'metric': 'extra', 'extra': 1}"),
                TestJson.tree("{'scope': '" + jobId + "', 'metric': 'tests'}")));

    var summary = service.summary(jobId);

    assertEquals(jobId, summary.scope());
    assertTrue(summary.measured());
    assertEquals(accuracy, summary.accuracy());
    assertEquals(24, summary.tests().path("total").asInt());
    assertFalse(TestJson.tree(summary).has("extra"));
  }

  @Test
  void summaryRejectsUnknownScope() {
    var error = assertThrows(ApiException.class, () -> service.summary("../x"));
    assertEquals("VALIDATION_FAILED", error.code());
  }

  @Test
  void regressionSplitsRunsAndEvalScoresWithinRange() {
    var now = Instant.parse("2026-11-21T06:00:00Z");
    Mockito.when(repository.regression("main", "2026-11-14T06:00:00.000Z"))
        .thenReturn(
            List.of(
                TestJson.tree(
                    "{'site': 'main', 'ts': '2026-11-20T06:00:00.000Z', 'passRate': 0.5,"
                        + " 'failed': ['prof_1'], 'ttl': 1}"),
                TestJson.tree("{'site': 'main', 'ts': '2026-11-21T05:00:00.000Z', 'score': 0.9}")));

    var result = service.regression("7d", now);

    assertEquals(
        TestJson.tree("{'ts': '2026-11-20T06:00:00.000Z', 'passRate': 0.5, 'failed': ['prof_1']}"),
        TestJson.tree(result.runs().getFirst()));
    assertEquals(
        TestJson.tree("{'ts': '2026-11-21T05:00:00.000Z', 'score': 0.9}"),
        TestJson.tree(result.evalScores().getFirst()));
    assertEquals(1, result.runs().size());
    assertEquals(1, result.evalScores().size());
  }

  @Test
  void regressionDefaultsTo24hAndRejectsOtherRanges() {
    var now = Instant.parse("2026-11-21T06:00:00Z");
    Mockito.when(repository.regression("main", "2026-11-20T06:00:00.000Z")).thenReturn(List.of());
    assertTrue(service.regression(null, now).runs().isEmpty());
    assertThrows(ApiException.class, () -> service.regression("30d", now));
  }
}
