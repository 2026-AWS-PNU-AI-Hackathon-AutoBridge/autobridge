package io.autobridge.api.diagnosis;

import io.autobridge.api.common.IdempotencyService.StoredResponse;
import io.autobridge.api.common.web.IdempotentRequests;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 진단 리포트(E2) · 새 진단 시작(E6, 202 — 진행은 A5로 본다). */
@RestController
@RequestMapping("/v1/devices/{deviceId}/diagnosis")
public class DiagnosisController {
  private final DiagnosisService diagnosis;
  private final IdempotentRequests idempotent;

  public DiagnosisController(DiagnosisService diagnosis, IdempotentRequests idempotent) {
    this.diagnosis = diagnosis;
    this.idempotent = idempotent;
  }

  @PostMapping
  public ResponseEntity<Object> start(
      @PathVariable String deviceId,
      @Valid @RequestBody(required = false) DiagnosisService.DiagnosisRequest body,
      HttpServletRequest request) {
    var input = body == null ? DiagnosisService.DiagnosisRequest.EMPTY : body;
    return idempotent.run(
        request,
        input,
        () -> {
          var accepted = diagnosis.start(deviceId, input);
          return StoredResponse.accepted(accepted, accepted.location());
        });
  }

  @GetMapping
  public DiagnosisService.Diagnosis latest(@PathVariable String deviceId) {
    return diagnosis.latest(deviceId);
  }
}
