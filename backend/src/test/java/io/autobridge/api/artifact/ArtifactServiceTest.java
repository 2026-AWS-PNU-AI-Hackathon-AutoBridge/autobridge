package io.autobridge.api.artifact;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.Contracts;
import io.autobridge.api.ai.ProfileFinalizer;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.job.JobRepository;
import io.autobridge.api.job.JobTypes.Job;
import io.autobridge.api.support.FakeS3;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import java.util.List;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

/** B4 — 승인된 작업만, 작업마다 I4가 확정한 판의 산출물 4종 주소. */
class ArtifactServiceTest {
  private final JobRepository jobs = Mockito.mock(JobRepository.class);
  private final ProfileFinalizer finalizer = Mockito.mock(ProfileFinalizer.class);
  private final ArtifactService service =
      new ArtifactService(
          jobs,
          finalizer,
          new ArtifactStore(
              new FakeS3().client,
              S3Presigner.builder()
                  .region(Region.AP_NORTHEAST_2)
                  .credentialsProvider(
                      StaticCredentialsProvider.create(AwsBasicCredentials.create("test", "test")))
                  .build(),
              TestProps.props()));

  static Job job(String status) {
    return TestJson.read(
        "{'jobId': 'job_a', 'type': 'integration', 'status': '%s',".formatted(status)
            + " 'device': {'name': 'PM-01', 'site': 'main', 'floor': '3F', 'deviceId': 'dev_1'}}",
        Job.class);
  }

  /** I4가 jobId마다 돌려주는 첫 결과 (같은 설비 dev_1을 job_a가 v1, job_b가 v2로 승인). */
  void finalizedPerJob() {
    for (var job : List.of("job_a:1", "job_b:2")) {
      String id = job.split(":")[0];
      int version = Integer.parseInt(job.split(":")[1]);
      Mockito.when(jobs.get(id)).thenReturn(job("approved"));
      Mockito.when(finalizer.finalize(id, "usr_2"))
          .thenReturn(
              new ProfileFinalizer.Finalized(
                  "prof_ls",
                  version,
                  "profiles/prof_ls/v" + version + "/profile.json",
                  null,
                  null));
    }
  }

  @Test
  void artifactsNeedApprovalAndKeepEachJobsVersion() {
    Mockito.when(jobs.get("job_123")).thenReturn(job("review"));
    assertEquals(
        "CONFLICT",
        assertThrows(ApiException.class, () -> service.list("job_123", "usr_2")).code());
    Mockito.verifyNoInteractions(finalizer);

    finalizedPerJob();
    for (var job : List.of("job_a:1", "job_b:2")) {
      var items = service.list(job.split(":")[0], "usr_2").items();
      String v = "/profiles/prof_ls/v" + job.split(":")[1] + "/";
      assertEquals(
          List.of("profile_json", "points_csv", "bacnet_csv", "integration_spec_pdf"),
          items.stream().map(item -> item.kind().value()).toList());
      assertEquals("연동설정서_PM-01.pdf", items.get(3).fileName());
      String url = items.get(3).url();
      assertTrue(url.contains(v + "artifacts/integration_spec.pdf?"), url);
      assertTrue(url.contains("X-Amz-Expires=600"), url);
      assertTrue(items.get(0).url().contains(v + "profile.json?"));
    }
  }

  @Test
  @Tag("contract")
  void artifactListMatchesContract() throws Exception {
    finalizedPerJob();
    Contracts.assertResponse(
        "B4", "get", "/v1/jobs/{jobId}/artifacts", 200, service.list("job_a", "usr_2"));
  }
}
