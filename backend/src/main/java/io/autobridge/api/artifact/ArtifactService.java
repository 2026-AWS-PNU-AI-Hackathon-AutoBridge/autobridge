package io.autobridge.api.artifact;

import io.autobridge.api.ai.ProfileFinalizer;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.job.JobRepository;
import io.autobridge.api.job.JobTypes.Status;
import java.util.List;
import org.springframework.stereotype.Service;

/** 산출물 4종 주소 (B4). 버전은 I4를 같은 jobId로 다시 불러 얻는다 (계약상 새 판을 만들지 않고 첫 결과). 승인된 작업만 (아니면 409). */
@Service
public class ArtifactService {
  private final JobRepository jobs;
  private final ProfileFinalizer finalizer;
  private final ArtifactStore artifacts;

  public ArtifactService(JobRepository jobs, ProfileFinalizer finalizer, ArtifactStore artifacts) {
    this.jobs = jobs;
    this.finalizer = finalizer;
    this.artifacts = artifacts;
  }

  /** 계약 ArtifactList. */
  public record ArtifactList(List<ArtifactStore.Item> items) {}

  public ArtifactList list(String jobId, String userId) {
    var job = jobs.get(jobId);
    var device = job.deviceOrNull();
    if (job.status() != Status.APPROVED || device == null)
      throw ApiException.conflict("Job is not approved");
    var result = finalizer.finalize(jobId, userId);
    return new ArtifactList(
        artifacts.list(result.profileId(), result.profileVersion(), result.s3Key(), device.name()));
  }
}
