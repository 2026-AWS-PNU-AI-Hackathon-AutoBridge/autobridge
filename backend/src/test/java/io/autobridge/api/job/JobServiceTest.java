package io.autobridge.api.job;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.Problem;
import io.autobridge.api.job.JobTypes.Create;
import io.autobridge.api.job.JobTypes.Job;
import io.autobridge.api.job.JobTypes.LogLine;
import io.autobridge.api.job.JobTypes.NewJob;
import io.autobridge.api.job.JobTypes.Status;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.support.TestValidation;
import io.autobridge.api.upload.UploadService;
import java.util.List;
import java.util.Set;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;

class JobServiceTest {
  static final String DOC = "doc_01ARZ3NDEKTSV4RRFFQ69G5FAV";
  static final String CONNECTION =
      "{'transport': 'modbus_tcp', 'host': '10.0.0.5', 'port': 502, 'slaveId': 1, 'baud': null,"
          + " 'parity': null, 'deviceInstance': null, 'pollMs': 1000}";

  final JobRepository repository = Mockito.mock(JobRepository.class);
  final UploadService uploads = Mockito.mock(UploadService.class);
  final PipelineStarter pipeline = Mockito.mock(PipelineStarter.class);
  final JobService service =
      new JobService(repository, uploads, pipeline, new JobLauncher(repository), TestProps.props());

  static Create create(String extra) {
    return TestJson.read(
        "{'docKey': '"
            + DOC
            + "', 'request': 'Read the meter',"
            + " 'device': {'name': 'PM-01', 'site': 'main', 'floor': '3F', 'deviceId': null,"
            + " 'vendor': 'LS ELECTRIC'}, 'connection': "
            + CONNECTION
            + extra
            + "}",
        Create.class);
  }

  static Job job(String json) {
    return TestJson.read(json, Job.class);
  }

  @Test
  void createsQueuedJobAndReturnsAcceptedLocation() {
    Mockito.when(uploads.requireUploaded(DOC, false)).thenReturn("uploads/" + DOC + "/source.xlsx");
    Mockito.when(pipeline.start(Mockito.anyString())).thenReturn("arn:execution:job");

    var accepted = service.create(create(", 'wanted': ['volt_avg'], 'mode': 'fresh'"));

    assertEquals(Status.QUEUED, accepted.status());
    assertTrue(accepted.location().startsWith("/api/v1/jobs/job_"));
    var captured = ArgumentCaptor.forClass(NewJob.class);
    Mockito.verify(repository).create(captured.capture());
    var stored = TestJson.tree(captured.getValue());
    assertEquals("queued", stored.path("status").asString());
    assertEquals("integration", stored.path("type").asString());
    assertEquals("main", stored.path("site").asString());
    assertEquals(
        TestJson.tree("{'docKey': '" + DOC + "', 'fileName': 'source.xlsx', 'docType': 'excel'}"),
        stored.path("doc"));
    assertEquals(TestJson.tree("{'done': 0, 'total': 6}"), stored.path("progress"));
    // 제조사 · 모델은 AI가 프로파일에 쓰므로 작업 설비 칸에 그대로 남긴다
    assertEquals("LS ELECTRIC", stored.at("/device/vendor").asString());
    assertEquals("modbus_tcp", stored.at("/connection/transport").asString());
    assertFalse(stored.has("step")); // 진행 칸은 AI가 채운다
    Mockito.verify(uploads).requireUploaded(DOC, false);
    Mockito.verify(repository).setExecutionId(captured.getValue().jobId(), "arn:execution:job");
  }

  @Test
  void pipelineStartFailureMarksJobFailed() {
    Mockito.when(uploads.requireUploaded(DOC, false)).thenReturn("uploads/" + DOC + "/source.pdf");
    Mockito.when(pipeline.start(Mockito.anyString()))
        .thenThrow(new ApiException(io.autobridge.api.common.ErrorCode.UPSTREAM_AI_FAILED, "x"));

    assertThrows(ApiException.class, () -> service.create(create("")));

    var problem = ArgumentCaptor.forClass(Problem.class);
    Mockito.verify(repository).failStart(Mockito.anyString(), problem.capture());
    assertEquals("Pipeline could not start", problem.getValue().detail());
    assertEquals(502, problem.getValue().status());
  }

  @Test
  void requestBodyIsCheckedAgainstContract() {
    // wanted = 표준 포인트 ID 글자 목록 (A2 PointRef 객체를 그대로 넣으면 400)
    assertThrows(
        JacksonException.class,
        () -> create(", 'wanted': [{'pointId': 'volt_avg', 'labelKo': '평균 전압'}]"));
    // connection은 여덟 칸이 모두 있어야 한다 (null 칸 포함)
    assertThrows(
        JacksonException.class,
        () ->
            TestJson.read(
                "{'docKey': 'd', 'request': 'r', 'device': {'name': 'a', 'site': 'main', 'floor': '1'},"
                    + " 'connection': {'transport': 'modbus_tcp', 'pollMs': 1000}}",
                Create.class));
    assertThrows(
        JacksonException.class,
        () -> create(", 'connection': " + CONNECTION.replace("modbus_tcp", "serial")));
    var tooLong =
        new Create(
            DOC,
            "가".repeat(JobTypes.MAX_REQUEST + 1),
            null,
            null,
            create("").device(),
            create("").connection(),
            null,
            null,
            null);
    assertEquals(Set.of("request"), TestValidation.invalid(tooLong));
    var blankSite =
        new Create(
            DOC,
            "r",
            null,
            null,
            new JobTypes.Device("PM", " ", "1F", null, null, null),
            create("").connection(),
            null,
            null,
            null);
    assertEquals(Set.of("device.site"), TestValidation.invalid(blankSite));
    assertEquals(Set.of(), TestValidation.invalid(create("")));
  }

  @Test
  void rejectsInvalidListArgumentsBeforeRepositoryCall() {
    assertThrows(ApiException.class, () -> service.list(101, null, null, null));
    assertThrows(ApiException.class, () -> service.list(10, null, "cancelled", null));
    assertThrows(ApiException.class, () -> service.list(10, null, null, "batch"));
    Mockito.verifyNoInteractions(repository);
  }

  @Test
  void detailCountsReviewLeftAndReadsPipelineLogs() {
    Mockito.when(repository.get("job_1"))
        .thenReturn(job("{'jobId': 'job_1', 'type': 'integration', 'status': 'review'}"));
    Mockito.when(repository.countReviewLeft("job_1")).thenReturn(2);
    var line = new LogLine("t", "parse", "info", "읽음");
    Mockito.when(repository.recentLogs("job_1", 50)).thenReturn(List.of(line));

    var detail = service.get("job_1", false);

    assertEquals(2, detail.reviewLeft());
    assertEquals(List.of(line), detail.logs());
    Mockito.when(repository.get("job_1"))
        .thenReturn(job("{'jobId': 'job_1', 'type': 'integration', 'status': 'approved'}"));
    assertEquals(0, service.get("job_1", false).reviewLeft());
  }

  @Test
  void includePointsReturnsEveryPointNotFirstPage() {
    Mockito.when(repository.get("job_1"))
        .thenReturn(job("{'jobId': 'job_1', 'type': 'integration', 'status': 'review'}"));
    List<JsonNode> points =
        IntStream.range(0, 332).mapToObj(i -> TestJson.tree("{'pointId': 'p" + i + "'}")).toList();
    Mockito.when(repository.allPoints("job_1")).thenReturn(points);

    assertEquals(332, service.get("job_1", true).points().size());
    assertEquals(0, service.get("job_1", false).points().size());
  }
}
