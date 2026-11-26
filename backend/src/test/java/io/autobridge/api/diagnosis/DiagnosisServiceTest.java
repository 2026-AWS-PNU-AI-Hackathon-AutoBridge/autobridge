package io.autobridge.api.diagnosis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.autobridge.api.Contracts;
import io.autobridge.api.ai.AiApiClient;
import io.autobridge.api.chat.ChatService;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.device.Device;
import io.autobridge.api.device.DeviceRepository;
import io.autobridge.api.job.JobLauncher;
import io.autobridge.api.job.JobRepository;
import io.autobridge.api.job.JobTypes.NewJob;
import io.autobridge.api.job.JobTypes.Type;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.support.TestValidation;
import java.util.Set;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

/** 진단 리포트(E2) · 새 진단(E6). E2는 causes · recommendations를 늘 보낸다. */
class DiagnosisServiceTest {
  final DeviceRepository devices = Mockito.mock(DeviceRepository.class);
  final DiagnosisRepository repository = Mockito.mock(DiagnosisRepository.class);
  final JobRepository jobs = Mockito.mock(JobRepository.class);
  final AiApiClient ai = Mockito.mock(AiApiClient.class);
  final DiagnosisService service =
      new DiagnosisService(
          devices,
          repository,
          new ChatService(new JobLauncher(jobs), ai, TestProps.props()),
          Mockito.mock(S3Presigner.class),
          TestProps.props());

  static DiagnosisReport report(String extra) {
    return TestJson.read(
        "{'deviceId': 'dev_1', 'createdAt': '2026-11-21T05:20:00.000000Z',"
            + " 'alarms': {'pf': true, 'freq': false, 'thd': false},"
            + " 'finding': '역률이 30분 동안 0.96에서 0.82로 떨어졌습니다.',"
            + " 'evidence': [{'page': 13, 'row': null, 'text': 'Status Flag bit3'}],"
            + " 'suggestedRequestId': null, 'chartKey': null, 'ttl': 1"
            + extra
            + "}",
        DiagnosisReport.class);
  }

  @Test
  @Tag("contract")
  void oldReportsGetEmptyCausesAndRecommendations() throws Exception {
    Mockito.when(repository.latest("dev_1")).thenReturn(report(""));

    var result = service.latest("dev_1");

    Contracts.assertResponse("E2", "get", "/v1/devices/{deviceId}/diagnosis", 200, result);
    assertEquals(0, result.causes().size());
    assertEquals(0, result.recommendations().size());
    assertNull(result.chartUrl());
    assertEquals(false, TestJson.tree(result).has("ttl"));
    assertEquals(false, TestJson.tree(result).has("chartKey"));
    Mockito.verify(devices).get("dev_1");
  }

  @Test
  @Tag("contract")
  void recommendationsAreCompletedWithDefaults() throws Exception {
    Mockito.when(repository.latest("dev_1"))
        .thenReturn(
            report(
                ", 'causes': ['역률 보상 콘덴서가 꺼짐'], 'recommendations': ["
                    + "{'action': '최대 수요전력 기록 초기화 승인 검토', 'reason': '월 점검', 'controlRequestId': 'cr_1'},"
                    + " {'action': '콘덴서 점검'}]"));

    var result = service.latest("dev_1");

    Contracts.assertResponse("E2", "get", "/v1/devices/{deviceId}/diagnosis", 200, result);
    assertEquals("cr_1", result.recommendations().getFirst().controlRequestId());
    assertNull(result.recommendations().getLast().controlRequestId());
    assertEquals("", result.recommendations().getLast().reason());
  }

  @Test
  void missingDiagnosisIsNotFound() {
    assertEquals(
        "NOT_FOUND", assertThrows(ApiException.class, () -> service.latest("dev_1")).code());
  }

  @Test
  void startCreatesDiagnosisJobForTheDevice() {
    Mockito.when(devices.get("dev_1"))
        .thenReturn(
            Device.registered(
                "dev_1", "PM-01", "main", "3F", "LS", "GIMAC", "modbus_tcp", "p", 1, false));

    var accepted = service.start("dev_1", new DiagnosisService.DiagnosisRequest("  "));

    assertEquals("queued", accepted.status().value());
    var job = ArgumentCaptor.forClass(NewJob.class);
    Mockito.verify(jobs).create(job.capture());
    assertEquals(Type.DIAGNOSIS, job.getValue().type());
    assertEquals("새 진단", job.getValue().request());
    assertEquals("PM-01", job.getValue().device().name());
    var task = ArgumentCaptor.forClass(Object.class);
    Mockito.verify(ai).post(Mockito.eq("/v1/chat"), task.capture(), Mockito.any());
    var sent = TestJson.tree(task.getValue());
    assertEquals("diagnosis", sent.path("mode").asString());
    assertEquals("diagnosis", sent.path("screen").asString());
    assertEquals("", sent.path("prompt").asString());
  }

  @Test
  void promptIsLimitedTo500() {
    assertEquals(
        Set.of("prompt"),
        TestValidation.invalid(new DiagnosisService.DiagnosisRequest("가".repeat(501))));
    assertEquals(Set.of(), TestValidation.invalid(DiagnosisService.DiagnosisRequest.EMPTY));
  }
}
