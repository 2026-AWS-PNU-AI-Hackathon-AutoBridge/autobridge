package io.autobridge.api.approval;

import io.autobridge.api.auth.SessionCodec;
import io.autobridge.api.common.IdempotencyService.StoredResponse;
import io.autobridge.api.common.web.IdempotentRequests;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** 연동 작업 승인 (B3, 관리자만 — SecurityConfig). 승인자는 세션 사용자. */
@RestController
public class ApprovalController {
  private final ApprovalService approval;
  private final IdempotentRequests idempotent;

  public ApprovalController(ApprovalService approval, IdempotentRequests idempotent) {
    this.approval = approval;
    this.idempotent = idempotent;
  }

  @PostMapping("/v1/jobs/{jobId}/approve")
  public ResponseEntity<Object> approve(
      @PathVariable String jobId,
      @Valid @RequestBody ApprovalService.ApproveRequest body,
      @AuthenticationPrincipal SessionCodec.SessionUser user,
      HttpServletRequest request) {
    return idempotent.run(
        request,
        body,
        () -> StoredResponse.ok(approval.approve(jobId, user.userId(), body.siteChecks())));
  }
}
