package io.autobridge.api.job;

import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.common.Problem;
import io.autobridge.api.job.JobTypes.Accepted;
import io.autobridge.api.job.JobTypes.NewJob;
import java.util.function.Supplier;
import org.springframework.stereotype.Component;

/**
 * 새 작업을 queued로 저장하고 시작한다 (A4 · C5 · E1 · E6 공용). 시작하지 못하면 작업을 failed로 남기고(error = 502 Problem) 오류를
 * 그대로 낸다.
 */
@Component
public class JobLauncher {
  private final JobRepository jobs;

  public JobLauncher(JobRepository jobs) {
    this.jobs = jobs;
  }

  /**
   * @param start 시작 호출. 실행 ID(Step Functions 실행 ARN)를 돌려주면 작업에 적고, null이면 적지 않는다.
   * @param failure 시작 실패 때 작업 error.detail
   */
  public Accepted launch(NewJob job, Supplier<String> start, String failure) {
    jobs.create(job);
    try {
      String execution = start.get();
      if (execution != null) jobs.setExecutionId(job.jobId(), execution);
    } catch (RuntimeException error) {
      jobs.failStart(job.jobId(), Problem.current(ErrorCode.UPSTREAM_AI_FAILED, failure));
      throw error;
    }
    return Accepted.queued(job.jobId());
  }
}
