package io.autobridge.api.job;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.Contracts;
import io.autobridge.api.job.JobTypes.Job;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.upload.UploadService;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** A5 · A6 · A7 응답 모양 — 저장 항목에 칸이 없어도 계약 기본값으로 채운다. */
@Tag("contract")
class JobResponseContractTest {
  @Test
  void immediatelyCreatedJobAndListMatchContract() throws Exception {
    var stored =
        TestJson.read(
            "{'jobId': 'job_123', 'type': 'integration', 'status': 'queued', 'step': null,"
                + " 'progress': {'done': 0, 'total': 6}, 'createdAt': '2026-11-20T00:00:00Z',"
                + " 'updatedAt': '2026-11-20T00:00:00Z', 'doc': {'docKey': 'doc_123'},"
                + " 'request': 'internal prompt', 'site': 'main'}",
            Job.class);
    var detail = JobViews.detail(stored);
    var summary = JobViews.summary(stored);
    assertNull(detail.siteChecks());
    assertNull(detail.doc()); // 칸이 모자란 doc은 null
    assertEquals("fresh", detail.mode());
    assertEquals(TestJson.tree("{'attempt': 0, 'max': 3, 'state': 'idle'}"), detail.repair());
    assertEquals("2026-11-20T00:00:00Z", summary.createdAt());
    assertNull(summary.stage());
    assertEquals(TestJson.tree("{'input': 0, 'output': 0}"), summary.tokens());
    assertEquals(0, summary.costUsd());
    Contracts.assertSchema("Job", detail);
    Contracts.assertSchema("JobList", new JobViews.JobList(List.of(summary), null));
    var json = TestJson.tree(detail);
    for (var key :
        List.of("result", "error", "executionId", "step", "device", "doc", "points", "logs"))
      assertTrue(json.has(key), key);
  }

  @Test
  void chatJobWithNumericProgressGetsDefaultProgress() throws Exception {
    var stored =
        TestJson.read(
            "{'jobId': 'job_9', 'type': 'chat', 'status': 'queued', 'step': 'queued', 'progress': 0,"
                + " 'createdAt': '2026-11-20T00:00:00Z', 'updatedAt': '2026-11-20T00:00:00Z'}",
            Job.class);
    var detail = JobViews.detail(stored);
    assertNull(detail.step()); // 대기 중이면 null
    assertEquals(TestJson.tree("{'done': 0, 'total': 6}"), detail.progress());
    Contracts.assertSchema("Job", detail);
  }

  /** 계약 예시 A5 그대로 저장된 작업(+ B3 siteChecks) → A5 · A7 응답이 계약을 지킨다. */
  @Test
  void a5SiteChecksAndA7ListFieldsMatchContract() throws Exception {
    var example = (ObjectNode) TestJson.raw(Contracts.example("A5", "response").toString());
    example.set(
        "siteChecks",
        TestJson.raw(Contracts.example("B3", "request").path("siteChecks").toString()));
    example.put("site", "main");
    var stored = TestJson.JSON.treeToValue(example, Job.class);
    var points = new ArrayList<JsonNode>();
    example.path("points").values().forEach(points::add);
    var base = JobViews.detail(stored);
    var detail = base.with(3, base.logs(), points);
    Contracts.assertResponse("A5", "get", "/v1/jobs/{jobId}", 200, detail);
    assertEquals(3, detail.siteChecks().size());
    assertEquals(TestJson.raw(example.path("logs").toString()), TestJson.tree(detail.logs()));

    var repository = Mockito.mock(JobRepository.class);
    Mockito.when(repository.page("main", 20, null, null, JobTypes.Type.DIAGNOSIS))
        .thenReturn(new JobRepository.Page(List.of(stored), null));
    var jobs =
        new JobService(
            repository,
            Mockito.mock(UploadService.class),
            Mockito.mock(PipelineStarter.class),
            new JobLauncher(repository),
            TestProps.props());
    var list = jobs.list(20, null, null, "diagnosis");
    Contracts.assertResponse("A7", "get", "/v1/jobs", 200, list);
    var item = list.items().getFirst();
    assertEquals("repair", item.stage());
    assertEquals(0.2104, item.costUsd().doubleValue());
    assertEquals("PM-01", item.deviceName());
  }

  @Test
  void detailedTraceKeepsAttemptsAndExcludesStorageKeys() throws Exception {
    var row =
        (ObjectNode)
            TestJson.raw(Contracts.example("A6", "response").path("attempts").get(0).toString());
    row.put("jobId", "job_123");
    row.put("sk", "attempt#1");
    var trace = JobViews.trace("job_123", List.of(row));
    Contracts.assertSchema("Trace", trace);
    assertEquals(1, trace.attempts().size());
    assertEquals(4, trace.attempts().getFirst().spans().size());
    Contracts.assertSchema("Trace", JobViews.trace("job_123", List.of()));
  }

  @Test
  void traceAttemptTakesPatchFromPatchSpanAndRetestAfterIt() {
    // ai Runtime 훅이 쓰는 줄 모양: 첫 시험(seq 1) → 쪽 읽기 → patch_profile(patch · evidence) → 재시험(retest)
    var patch = "{'path': 'points[*].source.wordOrder', 'before': 'CDAB', 'after': 'ABCD'}";
    var evidence = "{'page': 6, 'text': '41009 ... SWAP'}";
    List<JsonNode> rows =
        List.of(
            span(1, "run_twin_test", ", 'retest': {'passed': 0, 'total': 24}"),
            span(2, "read_manual_page", ""),
            span(3, "patch_profile", ", 'patch': " + patch + ", 'evidence': " + evidence),
            span(4, "run_twin_test", ", 'retest': {'passed': 24, 'total': 24}"));
    var attempt = JobViews.trace("job_1", rows).attempts().getFirst();
    assertEquals(TestJson.tree(patch), attempt.patch());
    assertEquals(TestJson.tree(evidence), attempt.evidence());
    assertEquals(TestJson.tree("{'passed': 24, 'total': 24}"), attempt.retest());
    assertEquals(4, attempt.spans().size());
    assertEquals("24항목 중 24 실패", attempt.failure().asString());
    var untested = JobViews.trace("job_1", rows.subList(0, 2)).attempts().getFirst();
    assertNull(untested.retest()); // 고치기 전 시험은 재시험이 아님
  }

  private static JsonNode span(int seq, String tool, String extra) {
    return TestJson.tree(
        "{'jobId': 'job_1', 'sk': 'a1#000%d', 'attempt': 1, 'seq': %d, 'tool': '%s',"
                .formatted(seq, seq, tool)
            + " 'failure': '24항목 중 24 실패'"
            + extra
            + "}");
  }

  @Test
  void listPassesFiltersAndUsesDatabaseCursor() {
    var repository = Mockito.mock(JobRepository.class);
    Mockito.when(repository.page("main", 1, null, JobTypes.Status.DONE, JobTypes.Type.INTEGRATION))
        .thenReturn(new JobRepository.Page(List.of(), "encoded-database-key"));
    var service =
        new JobService(
            repository,
            Mockito.mock(UploadService.class),
            Mockito.mock(PipelineStarter.class),
            new JobLauncher(repository),
            TestProps.props());
    assertEquals("encoded-database-key", service.list(1, null, "done", "integration").nextCursor());
  }
}
