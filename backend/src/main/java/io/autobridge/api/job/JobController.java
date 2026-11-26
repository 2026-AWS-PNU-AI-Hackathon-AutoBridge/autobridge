package io.autobridge.api.job;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.IdempotencyService.StoredResponse;
import io.autobridge.api.common.web.IdempotentRequests;
import io.autobridge.api.job.JobTypes.Create;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 연동 작업 시작(A4) · 상태(A5) · 기록(A6) · 목록(A7). */
@RestController
@RequestMapping("/v1/jobs")
public class JobController {
  private final JobService jobs;
  private final IdempotentRequests idempotent;

  public JobController(JobService jobs, IdempotentRequests idempotent) {
    this.jobs = jobs;
    this.idempotent = idempotent;
  }

  /** 202 + Location(A5 주소). */
  @PostMapping
  public ResponseEntity<Object> create(
      @Valid @RequestBody Create body, HttpServletRequest request) {
    return idempotent.run(
        request,
        body,
        () -> {
          var accepted = jobs.create(body);
          return StoredResponse.accepted(accepted, accepted.location());
        });
  }

  @GetMapping("/{jobId}")
  public JobViews.Detail get(
      @PathVariable String jobId, @RequestParam(required = false) String include) {
    return jobs.get(jobId, "points".equals(include));
  }

  @GetMapping("/{jobId}/trace")
  public JobViews.Trace trace(@PathVariable String jobId) {
    return jobs.trace(jobId);
  }

  @GetMapping
  public JobViews.JobList list(
      @RequestParam(defaultValue = "20") String limit,
      @RequestParam(required = false) String cursor,
      @RequestParam(required = false) String status,
      @RequestParam(required = false) String type) {
    int size;
    try {
      size = Integer.parseInt(limit);
    } catch (NumberFormatException error) {
      throw ApiException.invalid("Invalid limit");
    }
    return jobs.list(size, cursor, status, type);
  }
}
