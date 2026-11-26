package io.autobridge.api.job;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.Ids;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.job.JobTypes.Accepted;
import io.autobridge.api.job.JobTypes.Create;
import io.autobridge.api.job.JobTypes.Doc;
import io.autobridge.api.job.JobTypes.DocType;
import io.autobridge.api.job.JobTypes.NewJob;
import io.autobridge.api.job.JobTypes.Status;
import io.autobridge.api.job.JobTypes.Type;
import io.autobridge.api.upload.UploadService;
import java.time.Instant;
import java.util.List;
import org.springframework.stereotype.Service;

/** 연동 작업 시작(A4) · 상태(A5) · 기록(A6) · 목록(A7). */
@Service
public class JobService {
  static final int RECENT_LOGS = 50;
  static final int MAX_LIMIT = 100;
  private final JobRepository repository;
  private final UploadService uploads;
  private final PipelineStarter pipeline;
  private final JobLauncher launcher;
  private final String site;

  public JobService(
      JobRepository repository,
      UploadService uploads,
      PipelineStarter pipeline,
      JobLauncher launcher,
      AutobridgeProperties properties) {
    this.repository = repository;
    this.uploads = uploads;
    this.pipeline = pipeline;
    this.launcher = launcher;
    this.site = properties.site();
  }

  /** A4 — 올린 원본이 있어야 한다(없으면 404). 202 + 작업 ID. */
  public Accepted create(Create body) {
    String sourceKey = uploads.requireUploaded(body.docKey(), false);
    String jobId = Ids.next("job_");
    // ai Inspect 단계가 fileName의 확장자로 원본(uploads/<docKey>/source.<확장자>)을 찾는다.
    // docType은 원본 확장자로 정한 값이고, 스캔 PDF 판정 등 자세한 종류는 ai Inspect가 본다
    String extension = sourceKey.substring(sourceKey.lastIndexOf('.') + 1);
    var doc =
        new Doc(
            body.docKey(),
            sourceKey.substring(sourceKey.lastIndexOf('/') + 1),
            DocType.forExtension(extension));
    String now = Instant.now().toString();
    var job =
        new NewJob(
            jobId,
            // 파티션 키는 설정 site — 요청의 device.site로 정하면 A7 목록(설정 site로 조회)에서 빠진다
            site,
            Type.INTEGRATION,
            Status.QUEUED,
            null,
            JobViews.START,
            doc,
            body.request(),
            body.device(),
            body.wanted(),
            body.targetBms(),
            body.answers(),
            body.mode(),
            body.source(),
            body.connection().settings(),
            null,
            null,
            null,
            null,
            now,
            now);
    return launcher.launch(job, () -> pipeline.start(jobId), "Pipeline could not start");
  }

  /** A5. review 중에는 남은 수를 job_points에서 다시 센다(파이프라인은 jobs.reviewLeft를 쓰지 않음). */
  public JobViews.Detail get(String jobId, boolean includePoints) {
    var stored = repository.get(jobId);
    var job = JobViews.detail(stored);
    int left =
        stored.status() == Status.REVIEW ? repository.countReviewLeft(jobId) : job.reviewLeft();
    // 파이프라인 로그는 autobridge_job_logs의 최근 50줄 (없으면 작업 항목의 옛 logs)
    var logs = repository.recentLogs(jobId, RECENT_LOGS);
    // points는 계약 필수 칸 — include=points일 때만 모두 읽고(수백 줄일 수 있음), 아니면 빈 목록
    return job.with(
        left,
        logs.isEmpty() ? job.logs() : logs,
        includePoints ? repository.allPoints(jobId) : List.of());
  }

  /** A7 — 최근 순, limit 1~100, 상태 · 종류 거르기. */
  public JobViews.JobList list(int limit, String cursor, String status, String type) {
    if (limit < 1 || limit > MAX_LIMIT) throw ApiException.invalid("limit must be 1..100");
    Status statusFilter;
    Type typeFilter;
    try {
      statusFilter = status == null ? null : Status.of(status);
      typeFilter = type == null ? null : Type.of(type);
    } catch (IllegalArgumentException unknown) {
      throw ApiException.invalid("Invalid job filter");
    }
    var page = repository.page(site, limit, cursor, statusFilter, typeFilter);
    return new JobViews.JobList(
        page.items().stream().map(JobViews::summary).toList(), page.nextCursor());
  }

  /** A6. */
  public JobViews.Trace trace(String jobId) {
    repository.get(jobId);
    return JobViews.trace(jobId, repository.traces(jobId));
  }
}
