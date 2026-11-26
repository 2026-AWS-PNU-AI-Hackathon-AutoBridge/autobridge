package io.autobridge.api.testrun;

import io.autobridge.api.common.IdempotencyService.StoredResponse;
import io.autobridge.api.common.web.IdempotentRequests;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** 고장 주입 시험 (C5) — 202 + Location(A5 주소). */
@RestController
public class FaultTestController {
  private final FaultTestService faults;
  private final IdempotentRequests idempotent;

  public FaultTestController(FaultTestService faults, IdempotentRequests idempotent) {
    this.faults = faults;
    this.idempotent = idempotent;
  }

  @PostMapping("/v1/devices/{deviceId}/faults")
  public ResponseEntity<Object> start(
      @PathVariable String deviceId,
      @Valid @RequestBody FaultTestService.FaultRequest body,
      HttpServletRequest request) {
    return idempotent.run(
        request,
        body,
        () -> {
          var accepted = faults.start(deviceId, body);
          return StoredResponse.accepted(accepted, accepted.location());
        });
  }
}
