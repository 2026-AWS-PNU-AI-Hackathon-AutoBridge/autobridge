package io.autobridge.api.device;

import io.autobridge.api.auth.SessionCodec;
import io.autobridge.api.common.IdempotencyService.StoredResponse;
import io.autobridge.api.common.web.IdempotentRequests;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 설비 목록(C1) · 최신 값(C2) · 기록(C3) · 위치(C6) · 경보 확인(E7). */
@RestController
public class DeviceController {
  private final DeviceService devices;
  private final IdempotentRequests idempotent;

  public DeviceController(DeviceService devices, IdempotentRequests idempotent) {
    this.devices = devices;
    this.idempotent = idempotent;
  }

  @GetMapping("/v1/devices")
  public DeviceViews.DeviceList list(@RequestParam(required = false) String site) {
    return devices.list(site);
  }

  @GetMapping("/v1/devices/{deviceId}/points")
  public DeviceViews.Reading points(@PathVariable String deviceId) {
    return devices.latestReading(deviceId);
  }

  @GetMapping("/v1/devices/{deviceId}/history")
  public DeviceViews.History history(
      @PathVariable String deviceId,
      @RequestParam(required = false) String point,
      @RequestParam(required = false) String range) {
    return devices.history(deviceId, point, range);
  }

  /** C6 — 평면도 위 위치. */
  @PutMapping("/v1/devices/{deviceId}/location")
  public DeviceViews.DeviceLocation location(
      @PathVariable String deviceId, @Valid @RequestBody DeviceRequests.LocationUpdate body) {
    return devices.saveLocation(deviceId, body);
  }

  /** E7 — 경보 확인 (누가 · 언제 · 메모). 누가는 세션 사용자. */
  @PostMapping("/v1/devices/{deviceId}/alarm-ack")
  public ResponseEntity<Object> alarmAck(
      @PathVariable String deviceId,
      @Valid @RequestBody(required = false) DeviceRequests.AlarmAckRequest body,
      @AuthenticationPrincipal SessionCodec.SessionUser user,
      HttpServletRequest request) {
    var input = body == null ? DeviceRequests.AlarmAckRequest.EMPTY : body;
    return idempotent.run(
        request,
        input,
        () -> StoredResponse.ok(devices.acknowledgeAlarm(deviceId, input, user.userId())));
  }
}
