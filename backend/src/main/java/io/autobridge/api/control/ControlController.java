package io.autobridge.api.control;

import io.autobridge.api.auth.SessionCodec;
import io.autobridge.api.common.IdempotencyService.StoredResponse;
import io.autobridge.api.common.web.IdempotentRequests;
import io.autobridge.api.control.ControlTypes.ControlList;
import io.autobridge.api.control.ControlTypes.DecisionRequest;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 제어 요청 목록(E3) · 결정(E4, 관리자만 — SecurityConfig). */
@RestController
public class ControlController {
  private final ControlService control;
  private final IdempotentRequests idempotent;
  private final ControlNotifier notifier;

  public ControlController(
      ControlService control, IdempotentRequests idempotent, ControlNotifier notifier) {
    this.control = control;
    this.idempotent = idempotent;
    this.notifier = notifier;
  }

  @GetMapping("/v1/control-requests")
  public ControlList list(
      @RequestParam(required = false) String deviceId,
      @RequestParam(required = false) String status) {
    return control.list(deviceId, status);
  }

  @PostMapping("/v1/control-requests/{requestId}/decision")
  public ResponseEntity<Object> decide(
      @PathVariable String requestId,
      @Valid @RequestBody DecisionRequest body,
      @AuthenticationPrincipal SessionCodec.SessionUser user,
      HttpServletRequest request) {
    String actor = user.userId(); // 승인자 · 감사 기록 = 세션 사용자(본문 값을 믿지 않음)
    return idempotent.run(
        request,
        body,
        () -> {
          var result = control.decide(requestId, body, actor);
          notifier.decided(requestId, result.status()); // E5 control_approved · rejected
          return StoredResponse.ok(result);
        });
  }
}
