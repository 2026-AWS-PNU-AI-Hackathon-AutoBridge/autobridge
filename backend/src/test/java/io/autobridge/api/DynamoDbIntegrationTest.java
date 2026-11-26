package io.autobridge.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.autobridge.api.ai.ProfileFinalizer;
import io.autobridge.api.approval.ApprovalService;
import io.autobridge.api.artifact.ArtifactStore;
import io.autobridge.api.aws.ShadowClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.common.IdempotencyService;
import io.autobridge.api.common.IdempotencyService.StoredResponse;
import io.autobridge.api.control.ControlRepository;
import io.autobridge.api.control.ControlRepository.Changes;
import io.autobridge.api.control.ControlTypes.AuditAction;
import io.autobridge.api.control.ControlTypes.Status;
import io.autobridge.api.device.Device;
import io.autobridge.api.device.DeviceProvisioner;
import io.autobridge.api.device.DeviceRepository;
import io.autobridge.api.device.DeviceRequests;
import io.autobridge.api.device.DeviceService;
import io.autobridge.api.job.JobLauncher;
import io.autobridge.api.job.JobRepository;
import io.autobridge.api.job.JobService;
import io.autobridge.api.job.JobTypes;
import io.autobridge.api.job.JobTypes.NewJob;
import io.autobridge.api.job.JobTypes.SiteCheck;
import io.autobridge.api.job.JobViews;
import io.autobridge.api.job.PipelineStarter;
import io.autobridge.api.profile.ProfileStore;
import io.autobridge.api.support.FakeS3;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProfiles;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.testrun.TestRunService;
import io.autobridge.api.testrun.TestsRepository;
import io.autobridge.api.upload.UploadService;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.AdditionalAnswers;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.utility.DockerImageName;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeDefinition;
import software.amazon.awssdk.services.dynamodb.model.BillingMode;
import software.amazon.awssdk.services.dynamodb.model.CreateTableRequest;
import software.amazon.awssdk.services.dynamodb.model.DynamoDbException;
import software.amazon.awssdk.services.dynamodb.model.GlobalSecondaryIndex;
import software.amazon.awssdk.services.dynamodb.model.KeySchemaElement;
import software.amazon.awssdk.services.dynamodb.model.KeyType;
import software.amazon.awssdk.services.dynamodb.model.Projection;
import software.amazon.awssdk.services.dynamodb.model.ProjectionType;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.dynamodb.model.ScalarAttributeType;
import software.amazon.awssdk.services.dynamodb.model.UpdateItemRequest;
import software.amazon.awssdk.services.iot.IotClient;
import software.amazon.awssdk.services.iotdataplane.IotDataPlaneClient;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

/** 실제 DynamoDB(로컬 컨테이너)에서 조건부 쓰기 · 동시성 · 멱등 · 항목 ↔ record 변환을 확인한다. */
@Tag("integration")
class DynamoDbIntegrationTest {
  private static GenericContainer<?> container;
  private static DynamoDbClient db;
  private static final String PROFILE_KEY = "profiles/prof_ls/v1/profile.json";

  @BeforeAll
  static void start() throws Exception {
    container =
        new GenericContainer<>(
                DockerImageName.parse(
                    "amazon/dynamodb-local@sha256:6ada631ec7aa5fc83446855eb17233e3dad184fec47477e8140c6c569cfe0c86"))
            .withExposedPorts(8000);
    container.start();
    db =
        DynamoDbClient.builder()
            .region(Region.AP_NORTHEAST_2)
            .endpointOverride(
                URI.create("http://" + container.getHost() + ":" + container.getMappedPort(8000)))
            .credentialsProvider(
                StaticCredentialsProvider.create(AwsBasicCredentials.create("local", "local")))
            .build();
    var tables =
        new ObjectMapper()
            .readTree(
                Files.readString(
                    Path.of(System.getProperty("contractsDir"), "dynamodb-tables.json")))
            .path("tables");
    for (var table : tables) {
      var keys = new ArrayList<KeySchemaElement>();
      keys.add(key(table.path("partitionKey").asText(), KeyType.HASH));
      if (!table.path("sortKey").isNull())
        keys.add(key(table.path("sortKey").asText(), KeyType.RANGE));
      var attributes = new ArrayList<AttributeDefinition>();
      table
          .path("keyTypes")
          .properties()
          .forEach(e ->
              attributes.add(
                  AttributeDefinition.builder()
                      .attributeName(e.getKey())
                      .attributeType(ScalarAttributeType.fromValue(e.getValue().asText()))
                      .build()));
      var indexes = new ArrayList<GlobalSecondaryIndex>();
      for (var index : table.path("globalSecondaryIndexes")) {
        var indexKeys = new ArrayList<KeySchemaElement>();
        indexKeys.add(key(index.path("partitionKey").asText(), KeyType.HASH));
        if (!index.path("sortKey").isNull())
          indexKeys.add(key(index.path("sortKey").asText(), KeyType.RANGE));
        indexes.add(
            GlobalSecondaryIndex.builder()
                .indexName(index.path("name").asText())
                .keySchema(indexKeys)
                .projection(Projection.builder().projectionType(ProjectionType.ALL).build())
                .build());
      }
      var create =
          CreateTableRequest.builder()
              .tableName(table.path("name").asText())
              .keySchema(keys)
              .attributeDefinitions(attributes)
              .billingMode(BillingMode.PAY_PER_REQUEST);
      if (!indexes.isEmpty()) create.globalSecondaryIndexes(indexes);
      db.createTable(create.build());
    }
  }

  private static KeySchemaElement key(String name, KeyType type) {
    return KeySchemaElement.builder().attributeName(name).keyType(type).build();
  }

  @AfterAll
  static void stop() {
    if (db != null) db.close();
    if (container != null) container.stop();
  }

  private static JobRepository jobs() {
    return new JobRepository(db, TestJson.ITEMS, TestJson.JSON, TestProps.props());
  }

  private static DeviceRepository devices() {
    return new DeviceRepository(db, TestJson.ITEMS, TestProps.props());
  }

  private static void put(String table, String json) {
    db.putItem(PutItemRequest.builder().tableName(table).item(TestJson.item(json)).build());
  }

  /** 승인 대기 작업 (설비 deviceId 아직 없음). */
  private static void reviewJob(String jobId) {
    put(
        "autobridge_jobs",
        "{'jobId': '"
            + jobId
            + "', 'site': 'main', 'type': 'integration', 'status': 'review',"
            + " 'device': {'name': 'PM-01', 'site': 'main', 'floor': '3F', 'deviceId': null},"
            + " 'connection': {'transport': 'modbus_tcp', 'host': '10.0.3.21', 'pollMs': 1000}}");
  }

  /** 승인 서비스 (I4는 목, S3 · Shadow는 메모리). */
  private static ApprovalService approval(JobRepository jobs, FakeS3 s3) {
    var finalizer = Mockito.mock(ProfileFinalizer.class);
    Mockito.when(finalizer.finalize(Mockito.anyString(), Mockito.anyString()))
        .thenReturn(
            new ProfileFinalizer.Finalized("prof_ls", 1, PROFILE_KEY, "LS ELECTRIC", "GIMAC1000"));
    var shadows =
        new ShadowClient(Mockito.mock(IotDataPlaneClient.class), TestJson.JSON, TestProps.props());
    var presigner =
        S3Presigner.builder()
            .region(Region.AP_NORTHEAST_2)
            .credentialsProvider(
                StaticCredentialsProvider.create(AwsBasicCredentials.create("t", "t")))
            .build();
    return new ApprovalService(
        jobs,
        devices(),
        new DeviceProvisioner(devices(), Mockito.mock(IotClient.class), shadows, TestProps.props()),
        finalizer,
        new ProfileStore(s3.client, TestJson.JSON, TestProps.props()),
        new ArtifactStore(s3.client, presigner, TestProps.props()));
  }

  /** B3 두 건(승인자 다름)을 동시에 보내도 deviceId · 설비 · 확정 PDF는 하나이고 둘 다 같은 결과, 작업은 approved. */
  @Test
  void simultaneousApprovalsRegisterOneDevice() throws Exception {
    var jobs = jobs();
    reviewJob("job_123");
    put(
        "autobridge_job_points",
        "{'jobId': 'job_123', 'pointId': 'p1', 'confidence': 'review', 'reviewStatus': 'pending'}");
    assertEquals(1, jobs.countReviewLeft("job_123"));
    assertEquals(0, jobs.review("job_123", "p1", "ok", null, null));
    var s3 = new FakeS3().with(PROFILE_KEY, TestProfiles.bytes());
    var service = approval(jobs, s3);
    var pool = Executors.newFixedThreadPool(2);
    var start = new CountDownLatch(1);
    var results = new ArrayList<Future<ApprovalService.ApproveResult>>();
    for (var approver : List.of("usr_1", "usr_2"))
      results.add(
          pool.submit(() -> {
            start.await();
            return service.approve("job_123", approver, null);
          }));
    start.countDown();
    var first = results.get(0).get(30, TimeUnit.SECONDS);
    assertEquals(first, results.get(1).get(30, TimeUnit.SECONDS));
    pool.shutdown();
    assertEquals(JobTypes.Status.APPROVED, jobs.get("job_123").status());
    // 다른 시험이 만든 설비(다른 사이트)와 섞이지 않게 이 작업의 사이트(main)만 셈
    assertEquals(1, devices().bySite("main").size());
    // 서로 다른 승인자가 겹쳐도 PDF 승인 기록은 I4 확정 ProfileDoc(createdBy · createdAt) 하나
    String pdf = s3.pdfText("profiles/prof_ls/v1/artifacts/integration_spec.pdf");
    assertTrue(pdf.contains("usr_dev") && pdf.contains("2026-11-21T05:02:00Z"), pdf);
    assertFalse(pdf.contains("usr_1") || pdf.contains("usr_2"), pdf);
    assertEquals(4, s3.objects.size()); // profile.json + 산출물 3
    var device = devices().get(first.deviceId());
    assertEquals(first.deviceId(), device.deviceId());
    assertEquals(1, device.profileVersion());
    assertEquals("modbus_tcp", device.transport());
  }

  /** B3 승인은 끝났는데 멱등 응답 저장이 실패 → 첫 응답은 그대로 성공, 같은 키로 다시 보내도 다시 실행하지 않음(409 진행 중). */
  @Test
  void approvalRetryAfterLostIdempotencyResponseReturnsFirstResult() {
    var jobs = jobs();
    reviewJob("job_retry");
    var s3 = new FakeS3().with(PROFILE_KEY, TestProfiles.bytes());
    var service = approval(jobs, s3);
    var failing = Mockito.mock(DynamoDbClient.class, AdditionalAnswers.delegatesTo(db));
    Mockito.doThrow(DynamoDbException.builder().message("lost").build())
        .doAnswer(call -> db.updateItem(call.<UpdateItemRequest>getArgument(0)))
        .when(failing)
        .updateItem(Mockito.any(UpdateItemRequest.class));
    var idempotency = new IdempotencyService(failing, TestJson.JSON, TestProps.props());
    var key =
        new IdempotencyService.Key(
            "usr_1", UUID.randomUUID().toString(), "POST", "/api/v1/jobs/job_retry/approve");

    var first =
        idempotency.run(
            key, Map.of(), () -> StoredResponse.ok(service.approve("job_retry", "usr_1", null)));
    assertEquals(200, first.status());
    var approved = jobs.get("job_retry");
    assertEquals(JobTypes.Status.APPROVED, approved.status());
    assertEquals(
        new ApprovalService.ApproveResult(approved.deviceOrNull().deviceId(), "prof_ls", 1),
        first.body());
    assertEquals(4, s3.objects.size());
    var retry =
        assertThrows(
            ApiException.class,
            () -> idempotency.run(key, Map.of(), () -> fail("must not run again")));
    assertEquals(ErrorCode.CONFLICT, retry.errorCode());
  }

  /** B3 저장소: 남은 검토 재계산 · deviceId 한 번 · review → approved · 설비 처음 Put 다음 Update. */
  @Test
  void approvalWritesAreConditional() {
    var jobs = jobs();
    put(
        "autobridge_jobs",
        "{'jobId': 'job_b3', 'site': 'main', 'type': 'integration', 'status': 'review',"
            + " 'device': {'name': 'PM-01', 'deviceId': null}}");
    for (var point : List.of("p1:review", "p2:high"))
      put(
          "autobridge_job_points",
          "{'jobId': 'job_b3', 'pointId': '%s', 'confidence': '%s', 'reviewStatus': 'pending'}"
              .formatted(point.split(":")[0], point.split(":")[1]));
    assertEquals(1, jobs.countReviewLeft("job_b3"));
    assertTrue(jobs.assignDeviceId("job_b3", "dev_a"));
    assertFalse(jobs.assignDeviceId("job_b3", "dev_b"));
    assertEquals("dev_a", jobs.get("job_b3").deviceOrNull().deviceId());
    assertTrue(jobs.approve("job_b3", null));
    assertFalse(jobs.approve("job_b3", null));
    assertEquals(JobTypes.Status.APPROVED, jobs.get("job_b3").status());
    var devices = devices();
    devices.register(
        Device.registered("dev_a", "PM-01", "b3", "1F", null, null, null, "prof_ls", 1, false));
    devices.register(
        Device.registered("dev_a", null, "b3", null, "LS", "M", null, "prof_ls", 2, false));
    assertEquals("PM-01", devices.get("dev_a").name());
    assertEquals(2, devices.get("dev_a").profileVersion());
    assertEquals("LS", devices.get("dev_a").vendor());
  }

  /** devices location · alarmAck, jobs siteChecks, control version, tests report#. */
  @Test
  void v16FieldsAreStoredAndReadBackFromRealDatabase() {
    var devices = devices();
    devices.register(
        Device.registered("dev_v16", "PM-16", "v16", "2F", null, null, null, null, 1, false));
    var service = new DeviceService(devices, TestProps.props());
    service.saveLocation("dev_v16", new DeviceRequests.LocationUpdate("2F", 0.25, 0.75));
    service.acknowledgeAlarm("dev_v16", new DeviceRequests.AlarmAckRequest("확인"), "usr_1");
    var item = service.list("v16").items().getFirst();
    assertEquals(new Device.Location("2F", 0.25, 0.75), item.location());
    assertEquals("usr_1", item.alarmAck().by());
    assertEquals("확인", item.alarmAck().note());
    assertEquals(
        "NOT_FOUND",
        assertThrows(
                ApiException.class,
                () ->
                    service.saveLocation(
                        "dev_none", new DeviceRequests.LocationUpdate("1F", 0.0, 0.0)))
            .code());
    assertEquals(
        "NOT_FOUND",
        assertThrows(
                ApiException.class,
                () ->
                    service.acknowledgeAlarm("dev_none", DeviceRequests.AlarmAckRequest.EMPTY, "u"))
            .code());
    assertThrows(ApiException.class, () -> devices.get("dev_none"));

    var jobs = jobs();
    put(
        "autobridge_jobs",
        "{'jobId': 'job_v16', 'site': 'v16', 'type': 'integration', 'status': 'review'}");
    var checks = List.of(new SiteCheck("swap", "SWAP", true));
    assertTrue(jobs.approve("job_v16", checks));
    assertEquals(checks, JobViews.detail(jobs.get("job_v16")).siteChecks());

    var control = new ControlRepository(db, TestJson.ITEMS, TestProps.props());
    put(
        "autobridge_control_requests",
        "{'requestId': 'cr_v16', 'deviceId': 'dev_v16', 'status': 'pending',"
            + " 'createdAt': '2026-11-21T05:30:00.000000Z'}");
    var approved = control.transition("cr_v16", Status.PENDING, Status.APPROVED, Changes.NONE);
    assertEquals(2, approved.version());
    var executing = control.transition("cr_v16", Status.APPROVED, Status.EXECUTING, Changes.NONE);
    assertEquals(3, executing.version());

    var report =
        "{'jobId': 'job_v16', 'deviceName': 'PM-16', 'result': 'pass',"
            + " 'checkedAt': '2026-11-21T05:01:30.000Z', 'evidenceUrl': null}";
    for (var scope : List.of("all", "job_v16"))
      put(
          "autobridge_tests",
          "{'scope': '" + scope + "', 'metric': 'report#job_v16', 'report': " + report + "}");
    var tests = new TestRunService(new TestsRepository(db, TestProps.props()), TestProps.props());
    assertEquals(TestJson.tree("[" + report + "]"), TestJson.tree(tests.summary("all").reports()));
  }

  @Test
  void conditionalCreateAndFilteredCursorUseRealDatabase() {
    var repository = jobs();
    put(
        "autobridge_jobs",
        "{'jobId': 'job_page_a', 'site': 'page', 'status': 'done', 'type': 'integration'}");
    put(
        "autobridge_jobs",
        "{'jobId': 'job_page_b', 'site': 'page', 'status': 'queued', 'type': 'integration'}");
    var duplicate =
        NewJob.task("job_page_a", "page", JobTypes.Type.CHAT, "x", null, null, null, null, null);
    assertEquals(
        "CONFLICT", assertThrows(ApiException.class, () -> repository.create(duplicate)).code());
    var first = repository.page("page", 1, null, JobTypes.Status.DONE, JobTypes.Type.INTEGRATION);
    assertTrue(first.items().isEmpty());
    assertNotNull(first.nextCursor());
    var second =
        repository.page(
            "page", 1, first.nextCursor(), JobTypes.Status.DONE, JobTypes.Type.INTEGRATION);
    assertEquals("job_page_a", second.items().getFirst().jobId());
    assertThrows(
        ApiException.class, () -> repository.page("other-site", 1, first.nextCursor(), null, null));
    assertThrows(ApiException.class, () -> repository.page("page", 1, "invalid", null, null));
  }

  @Test
  void failedPipelineStartRemainsAValidPublicJob() throws Exception {
    var body = TestJson.parse(Contracts.example("A4", "request").toString(), JobTypes.Create.class);
    var repository = Mockito.spy(jobs());
    var pipeline = Mockito.mock(PipelineStarter.class);
    Mockito.when(pipeline.start(Mockito.anyString()))
        .thenThrow(new ApiException(ErrorCode.UPSTREAM_AI_FAILED, "Pipeline could not start"));
    var uploads = Mockito.mock(UploadService.class);
    Mockito.when(uploads.requireUploaded(Mockito.anyString(), Mockito.eq(false)))
        .thenAnswer(call -> "uploads/" + call.getArgument(0) + "/source.pdf");
    var service =
        new JobService(
            repository, uploads, pipeline, new JobLauncher(repository), TestProps.props());
    assertThrows(ApiException.class, () -> service.create(body));
    var created = ArgumentCaptor.forClass(NewJob.class);
    Mockito.verify(repository).create(created.capture());
    var job = repository.get(created.getValue().jobId());
    assertEquals(JobTypes.Status.FAILED, job.status());
    assertEquals("UPSTREAM_AI_FAILED", job.error().path("code").asString());
    var view = JobViews.detail(job);
    assertNull(view.siteChecks()); // 승인 전
    assertEquals("text_pdf", view.doc().docType());
    Contracts.assertSchema("Job", view);
  }

  @Test
  void simultaneousIdempotencyRequestsExecuteWorkOnceAndReplay() throws Exception {
    var service = new IdempotencyService(db, TestJson.JSON, TestProps.props());
    var key =
        new IdempotencyService.Key(null, UUID.randomUUID().toString(), "POST", "/api/v1/jobs");
    var started = new CountDownLatch(1);
    var release = new CountDownLatch(1);
    var executions = new AtomicInteger();
    try (var executor = Executors.newSingleThreadExecutor()) {
      var first =
          executor.submit(() ->
              service.run(
                  key,
                  Map.of("value", 1),
                  () -> {
                    executions.incrementAndGet();
                    started.countDown();
                    try {
                      assertTrue(release.await(10, TimeUnit.SECONDS));
                    } catch (InterruptedException error) {
                      Thread.currentThread().interrupt();
                      throw new IllegalStateException(error);
                    }
                    return StoredResponse.accepted(
                        Map.of("jobId", "job_once"), "/api/v1/jobs/job_once");
                  }));
      try {
        assertTrue(started.await(10, TimeUnit.SECONDS));
        assertEquals(
            "CONFLICT",
            assertThrows(
                    ApiException.class,
                    () -> service.run(key, Map.of("value", 1), () -> fail("duplicate work")))
                .code());
      } finally {
        release.countDown();
      }
      assertEquals(202, first.get(10, TimeUnit.SECONDS).status());
      var replay = service.run(key, Map.of("value", 1), () -> fail("replay must not execute"));
      assertEquals("/api/v1/jobs/job_once", replay.location());
      assertEquals(202, replay.status());
      assertEquals(TestJson.tree("{'jobId': 'job_once'}"), replay.body());
      assertEquals(1, executions.get());
      // 같은 키 · 다른 본문은 409 IDEMPOTENCY_CONFLICT
      assertEquals(
          ErrorCode.IDEMPOTENCY_CONFLICT,
          assertThrows(
                  ApiException.class,
                  () -> service.run(key, Map.of("value", 2), () -> fail("must not run")))
              .errorCode());
    }
  }

  @Test
  void controlTransitionsAreConditionalAndAuditIsAppendOnly() throws Exception {
    var repository = new ControlRepository(db, TestJson.ITEMS, TestProps.props());
    put(
        "autobridge_control_requests",
        "{'requestId': 'cr_it', 'deviceId': 'dev_it', 'status': 'pending',"
            + " 'createdAt': '2026-11-21T05:30:00.000000Z',"
            + " 'command': {'name': 'MAX DEMAND W RESET', 'register': 1101, 'address': 1100, 'fc': 5,"
            + " 'value': 65280}}");
    var executor = Executors.newFixedThreadPool(2);
    try {
      var tries =
          executor.invokeAll(
              List.<Callable<ControlRepositoryResult>>of(
                  () ->
                      new ControlRepositoryResult(
                          repository.transition(
                              "cr_it", Status.PENDING, Status.APPROVED, Changes.decidedBy("a"))),
                  () ->
                      new ControlRepositoryResult(
                          repository.transition(
                              "cr_it", Status.PENDING, Status.APPROVED, Changes.decidedBy("b")))));
      int won = 0;
      for (var attempt : tries) if (attempt.get().request() != null) won++;
      assertEquals(1, won);
    } finally {
      executor.shutdown();
    }
    assertNull(repository.transition("cr_it", Status.PENDING, Status.REJECTED, Changes.NONE));
    var done =
        repository.transition(
            "cr_it",
            Status.APPROVED,
            Status.EXECUTING,
            Changes.readback(TestJson.tree("{'maxDemandW': 0}")));
    assertEquals(Status.EXECUTING, done.status());
    assertEquals(65280, done.command().value());
    assertEquals(0, done.readback().path("maxDemandW").asInt());
    assertNull(
        repository.transition("cr_it", Status.EXECUTING, Status.DONE, Changes.NONE, "stale"));
    assertEquals(
        Status.EXECUTING,
        repository
            .transition("cr_it", Status.EXECUTING, Status.EXECUTING, Changes.NONE, done.updatedAt())
            .status());
    assertEquals(1, repository.byDevice("dev_it", 50).size());
    for (int i = 0; i < 3; i++) repository.audit("cr_it", "usr_1", AuditAction.APPROVED, null);
    var audit = repository.audits("cr_it");
    assertEquals(3, audit.size());
    assertEquals(
        List.of("ts", "actor", "action", "detail"),
        List.copyOf(TestJson.tree(audit.getFirst()).propertyNames()));
    assertEquals("approved", audit.getFirst().action());
  }

  private record ControlRepositoryResult(io.autobridge.api.control.ControlTypes.Request request) {}
}
