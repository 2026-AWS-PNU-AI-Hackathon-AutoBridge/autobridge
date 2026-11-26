package io.autobridge.api.approval;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.ai.ProfileFinalizer;
import io.autobridge.api.artifact.ArtifactStore;
import io.autobridge.api.aws.ShadowClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.device.Device;
import io.autobridge.api.device.DeviceProvisioner;
import io.autobridge.api.device.DeviceRepository;
import io.autobridge.api.job.JobRepository;
import io.autobridge.api.job.JobTypes.Job;
import io.autobridge.api.job.JobTypes.SiteCheck;
import io.autobridge.api.profile.ProfileStore;
import io.autobridge.api.support.FakeS3;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProfiles;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.support.TestValidation;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryResponse;
import software.amazon.awssdk.services.iot.IotClient;
import software.amazon.awssdk.services.iot.model.CreateThingRequest;
import software.amazon.awssdk.services.iot.model.ResourceAlreadyExistsException;
import software.amazon.awssdk.services.iotdataplane.IotDataPlaneClient;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

class ApprovalServiceTest {
  static final String PROFILE_KEY = "profiles/prof_ls/v1/profile.json";
  private final JobRepository jobs = Mockito.mock(JobRepository.class);
  private final DeviceRepository devices = Mockito.mock(DeviceRepository.class);
  private final ProfileFinalizer finalizer = Mockito.mock(ProfileFinalizer.class);
  private final IotClient iot = Mockito.mock(IotClient.class);
  private final FakeS3 s3 = new FakeS3().with(PROFILE_KEY, TestProfiles.bytes());
  private final ShadowClient shadows =
      new ShadowClient(Mockito.mock(IotDataPlaneClient.class), TestJson.JSON, TestProps.props());

  static S3Presigner presigner() {
    return S3Presigner.builder()
        .region(Region.AP_NORTHEAST_2)
        .credentialsProvider(
            StaticCredentialsProvider.create(AwsBasicCredentials.create("test", "test")))
        .build();
  }

  private ApprovalService service(AutobridgeProperties properties) {
    return service(jobs, properties);
  }

  private ApprovalService service(JobRepository repository, AutobridgeProperties properties) {
    return new ApprovalService(
        repository,
        devices,
        new DeviceProvisioner(devices, iot, shadows, properties),
        finalizer,
        new ProfileStore(s3.client, TestJson.JSON, properties),
        new ArtifactStore(s3.client, presigner(), properties));
  }

  static Job job(String status, String deviceId) {
    return TestJson.read(
        "{'jobId': 'job_123', 'type': 'integration', 'status': '%s',".formatted(status)
            + " 'device': {'name': 'PM-01', 'site': 'main', 'floor': '3F', 'deviceId': "
            + (deviceId == null ? "null" : "'" + deviceId + "'")
            + "}, 'connection': {'transport': 'modbus_tcp', 'host': '10.0.3.21', 'pollMs': 1000}}",
        Job.class);
  }

  /** I4 예시 응답 · 확정 프로파일 · 승인 대기 작업을 준비한다. */
  void readyToApprove() {
    Mockito.when(jobs.get("job_123"))
        .thenReturn(job("review", null))
        .thenReturn(job("review", "dev_1"));
    Mockito.when(finalizer.finalize(Mockito.eq("job_123"), Mockito.any()))
        .thenReturn(
            new ProfileFinalizer.Finalized("prof_ls", 1, PROFILE_KEY, "LS ELECTRIC", "GIMAC1000"));
  }

  @Test
  void refusesWhenReviewIsLeftWithoutCallingAi() {
    Mockito.when(jobs.get("job_123")).thenReturn(job("review", null));
    Mockito.when(jobs.countReviewLeft("job_123")).thenReturn(1);
    var error =
        assertThrows(
            ApiException.class, () -> service(TestProps.props()).approve("job_123", "usr_1", null));
    assertEquals("REVIEW_NOT_DONE", error.code());
    Mockito.verifyNoInteractions(finalizer, devices);
  }

  @Test
  void refusesJobNotInReview() {
    Mockito.when(jobs.get("job_123")).thenReturn(job("running", null));
    var error =
        assertThrows(
            ApiException.class, () -> service(TestProps.props()).approve("job_123", "usr_1", null));
    assertEquals("CONFLICT", error.code());
  }

  @Test
  void approveWritesArtifactsDeviceShadowThenStatus() {
    readyToApprove();
    var result = service(TestProps.props()).approve("job_123", "usr_1", null);

    assertEquals(new ApprovalService.ApproveResult("dev_1", "prof_ls", 1), result);
    Mockito.verify(finalizer).finalize("job_123", "usr_1");
    assertEquals(
        Set.of(
            PROFILE_KEY,
            "profiles/prof_ls/v1/artifacts/points.csv",
            "profiles/prof_ls/v1/artifacts/bacnet_objects.csv",
            "profiles/prof_ls/v1/artifacts/integration_spec.pdf"),
        s3.objects.keySet());
    var record = ArgumentCaptor.forClass(Device.class);
    Mockito.verify(devices).register(record.capture());
    assertEquals("dev_1", record.getValue().deviceId());
    assertEquals("modbus_tcp", record.getValue().transport());
    assertEquals("GIMAC1000", record.getValue().model());
    assertEquals(1, record.getValue().profileVersion());
    var config = shadows.get("dev_1", "config").desired();
    assertEquals(PROFILE_KEY, config.path("s3Key").asString());
    assertEquals("10.0.3.21", config.at("/connection/host").asString());
    var order = Mockito.inOrder(jobs, finalizer, devices);
    order.verify(jobs).assignDeviceId(Mockito.eq("job_123"), Mockito.startsWith("dev_"));
    order.verify(finalizer).finalize("job_123", "usr_1");
    order.verify(devices).register(Mockito.any());
    order.verify(jobs).approve("job_123", null);
    Mockito.verifyNoInteractions(iot);
  }

  /** 이미 승인된 작업(멱등 응답 저장 실패 뒤 다시 옴)은 I4 첫 결과로 같은 응답, 다시 쓰지 않는다. */
  @Test
  void approvedJobAnswersWithFirstResult() {
    Mockito.when(jobs.get("job_123")).thenReturn(job("approved", "dev_1"));
    Mockito.when(finalizer.finalize("job_123", "usr_1"))
        .thenReturn(new ProfileFinalizer.Finalized("prof_ls", 1, PROFILE_KEY, null, null));

    assertEquals(
        new ApprovalService.ApproveResult("dev_1", "prof_ls", 1),
        service(TestProps.props()).approve("job_123", "usr_1", null));
    Mockito.verifyNoInteractions(devices);
    Mockito.verify(jobs, Mockito.never()).approve(Mockito.any(), Mockito.any());
  }

  /** B3 siteChecks — 모양이 틀리면 @Valid에서 400 (승인 전), 맞으면 승인과 함께 저장. */
  @Test
  void siteChecksAreValidatedAndStoredWithApproval() {
    for (var bad :
        List.of(
            "{'siteChecks': [{'id': 'swap', 'label': 'SWAP'}]}",
            "{'siteChecks': [{'id': '', 'label': 'SWAP', 'checked': true}]}"))
      assertTrue(
          !TestValidation.invalid(TestJson.read(bad, ApprovalService.ApproveRequest.class))
              .isEmpty(),
          bad);
    for (var unreadable :
        List.of(
            "{'siteChecks': 'swap'}",
            "{'siteChecks': [{'id': 'swap', 'label': 3, 'checked': true}]}"))
      assertThrows(
          tools.jackson.core.JacksonException.class,
          () -> TestJson.read(unreadable, ApprovalService.ApproveRequest.class),
          unreadable);
    var tooMany = new java.util.ArrayList<SiteCheck>();
    for (int i = 0; i <= ApprovalService.MAX_SITE_CHECKS; i++)
      tooMany.add(new SiteCheck("c" + i, "확인", true));
    assertEquals(
        Set.of("siteChecks"), TestValidation.invalid(new ApprovalService.ApproveRequest(tooMany)));

    readyToApprove();
    // 계약 밖 칸(extra)은 읽을 때 버린다 — 저장되는 것은 세 칸
    var request =
        TestJson.read(
            "{'siteChecks': [{'id': 'swap', 'label': '두 칸 순서(SWAP) 실제 설정', 'checked': true,"
                + " 'extra': 1}, {'id': 'giga', 'label': 'Giga 카운터 곱셈값', 'checked': false}]}",
            ApprovalService.ApproveRequest.class);
    assertEquals(Set.of(), TestValidation.invalid(request));
    service(TestProps.props()).approve("job_123", "usr_1", request.siteChecks());
    Mockito.verify(jobs)
        .approve(
            "job_123",
            List.of(
                new SiteCheck("swap", "두 칸 순서(SWAP) 실제 설정", true),
                new SiteCheck("giga", "Giga 카운터 곱셈값", false)));
    assertEquals(
        TestJson.tree("{'id': 'giga', 'label': 'Giga 카운터 곱셈값', 'checked': false}"),
        TestJson.tree(request.siteChecks().get(1)));
  }

  /** 승인 기록은 job_points 모든 페이지 — 둘째 페이지의 포인트 · 메모도 PDF에 들어간다. */
  @Test
  void specPdfIncludesReviewsFromEveryPage() throws Exception {
    readyToApprove();
    var db = Mockito.mock(DynamoDbClient.class, Mockito.CALLS_REAL_METHODS);
    Mockito.doReturn(page("p_first", "첫쪽메모", true), page("p_second", "둘째쪽메모", false))
        .when(db)
        .query(Mockito.any(QueryRequest.class));
    var paged =
        Mockito.spy(new JobRepository(db, TestJson.ITEMS, TestJson.JSON, TestProps.props()));
    Mockito.doReturn(job("review", "dev_1")).when(paged).get("job_123");
    Mockito.doReturn(0).when(paged).countReviewLeft("job_123");
    Mockito.doReturn(true).when(paged).approve("job_123", null);

    service(paged, TestProps.props()).approve("job_123", "usr_1", null);

    String text = s3.pdfText("profiles/prof_ls/v1/artifacts/integration_spec.pdf");
    for (var expected : List.of("p_first", "첫쪽메모", "p_second", "둘째쪽메모"))
      assertTrue(text.contains(expected), expected);
    Mockito.verify(db, Mockito.times(2)).query(Mockito.any(QueryRequest.class));
  }

  private static QueryResponse page(String pointId, String note, boolean more) {
    var item =
        Map.of(
            "jobId", AttributeValue.fromS("job_123"),
            "pointId", AttributeValue.fromS(pointId),
            "reviewStatus", AttributeValue.fromS("edited"),
            "reviewNote", AttributeValue.fromS(note));
    var page = QueryResponse.builder().items(List.of(item)).count(1);
    if (more)
      page.lastEvaluatedKey(Map.of("jobId", item.get("jobId"), "pointId", item.get("pointId")));
    return page.build();
  }

  @Test
  void existingThingCountsAsCreatedAndArtifactsAreWrittenOnce() {
    readyToApprove();
    Mockito.when(iot.createThing(Mockito.any(CreateThingRequest.class)))
        .thenThrow(ResourceAlreadyExistsException.builder().message("exists").build());

    service(TestProps.iotCore()).approve("job_123", "usr_1", null);

    Mockito.verify(iot)
        .createThing(CreateThingRequest.builder().thingName("autobridge-dev_1").build());
    Mockito.verify(jobs).approve("job_123", null);
    // 다시 승인해도 확정된 산출물은 그대로 (If-None-Match: *)
    var pdf = s3.objects.get("profiles/prof_ls/v1/artifacts/integration_spec.pdf");
    Mockito.when(jobs.get("job_123")).thenReturn(job("review", "dev_1"));
    service(TestProps.iotCore()).approve("job_123", "usr_1", null);
    assertTrue(pdf == s3.objects.get("profiles/prof_ls/v1/artifacts/integration_spec.pdf"));
  }
}
