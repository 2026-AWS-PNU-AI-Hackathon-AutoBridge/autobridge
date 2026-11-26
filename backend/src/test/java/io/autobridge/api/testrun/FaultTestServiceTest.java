package io.autobridge.api.testrun;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.Contracts;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.device.Device;
import io.autobridge.api.device.DeviceRepository;
import io.autobridge.api.job.JobLauncher;
import io.autobridge.api.job.JobRepository;
import io.autobridge.api.job.JobTypes.NewJob;
import io.autobridge.api.job.JobTypes.Type;
import io.autobridge.api.job.PipelineStarter;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.testrun.FaultTestService.FaultRequest;
import io.autobridge.api.testrun.FaultTestService.FaultType;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.CopyObjectRequest;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Response;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import tools.jackson.core.JacksonException;

/** C5 고장 주입 시험 — 확정 프로파일을 작업 사본으로 복사하고 파이프라인을 twin_test부터. */
class FaultTestServiceTest {
  private final DeviceRepository devices = Mockito.mock(DeviceRepository.class);
  private final JobRepository jobs = Mockito.mock(JobRepository.class);
  private final PipelineStarter pipeline = Mockito.mock(PipelineStarter.class);
  private final S3Client s3 = Mockito.mock(S3Client.class);
  private final FaultTestService service =
      new FaultTestService(devices, new JobLauncher(jobs), pipeline, s3, TestProps.props());

  static Device device(String profileId) {
    return Device.registered(
        "dev_123", "PM-01", "main", "3F", "LS", "GIMAC", "modbus_tcp", profileId, 2, false);
  }

  @Test
  void faultCopiesConfirmedProfileIntoJobDraft() {
    Mockito.when(devices.get("dev_123")).thenReturn(device("prof_ls"));

    var accepted = service.start("dev_123", new FaultRequest(FaultType.WORD_SWAP));

    assertTrue(accepted.location().startsWith("/api/v1/jobs/job_"));
    var copy = ArgumentCaptor.forClass(CopyObjectRequest.class);
    Mockito.verify(s3).copyObject(copy.capture());
    assertEquals("profiles/prof_ls/v2/profile.json", copy.getValue().sourceKey());
    var captured = ArgumentCaptor.forClass(NewJob.class);
    Mockito.verify(jobs).create(captured.capture());
    var job = captured.getValue();
    assertEquals(Type.FAULT_TEST, job.type());
    assertEquals("jobs/" + job.jobId() + "/profile.draft.json", job.draftKey());
    assertEquals(copy.getValue().destinationKey(), job.draftKey());
    assertEquals("word_swap", job.fault().type());
    assertEquals("dev_123", job.device().deviceId());
    var input = ArgumentCaptor.forClass(PipelineStarter.Input.class);
    Mockito.verify(pipeline).start(input.capture());
    assertEquals(
        new PipelineStarter.Input(
            job.jobId(), PipelineStarter.Entry.TWIN_TEST, job.fault(), "dev_123"),
        input.getValue());
  }

  @Test
  void faultWithoutConfirmedProfileIsConflict() {
    Mockito.when(devices.get("dev_123")).thenReturn(device(null));
    var noProfile =
        assertThrows(
            ApiException.class, () -> service.start("dev_123", new FaultRequest(FaultType.SCALE)));
    assertEquals(409, noProfile.status().value());

    Mockito.when(devices.get("dev_123")).thenReturn(device("prof_ls"));
    Mockito.when(s3.copyObject(Mockito.any(CopyObjectRequest.class)))
        .thenThrow(NoSuchKeyException.builder().statusCode(404).message("missing").build());
    Mockito.when(s3.listObjectsV2(Mockito.any(ListObjectsV2Request.class)))
        .thenReturn(ListObjectsV2Response.builder().build());
    var missing =
        assertThrows(
            ApiException.class, () -> service.start("dev_123", new FaultRequest(FaultType.SCALE)));
    assertEquals("CONFLICT", missing.code());
    Mockito.verifyNoInteractions(jobs, pipeline);
  }

  @Test
  void onlyContractFaultTypesAreAccepted() {
    assertThrows(
        JacksonException.class, () -> TestJson.read("{'type': 'flip'}", FaultRequest.class));
    assertEquals(
        FaultType.GIGA_MISSING,
        TestJson.read("{'type': 'giga_missing'}", FaultRequest.class).type());
  }

  @Test
  @Tag("contract")
  void faultAcceptedMatchesContract() throws Exception {
    Mockito.when(devices.get("dev_123")).thenReturn(device("prof_ls"));
    var accepted = service.start("dev_123", new FaultRequest(FaultType.WORD_SWAP));
    Contracts.assertResponse("C5", "post", "/v1/devices/{deviceId}/faults", 202, accepted);
    assertTrue(
        Contracts.publicSpec()
            .at("/paths/~1v1~1devices~1{deviceId}~1faults/post/responses/202/headers")
            .has("Location"));
  }
}
