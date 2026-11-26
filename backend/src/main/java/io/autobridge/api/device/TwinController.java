package io.autobridge.api.device;

import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 가상 미터 조작(C4) · 상태(C7). */
@RestController
@RequestMapping("/v1/twin/{deviceId}")
public class TwinController {
  private final TwinService twin;

  public TwinController(TwinService twin) {
    this.twin = twin;
  }

  @PutMapping
  public Twin.State update(@PathVariable String deviceId, @Valid @RequestBody Twin.Update body) {
    return twin.update(deviceId, body);
  }

  /** 목표 · 지금 값 · 기준 전압 · 경보 비트 · 적용 시각. */
  @GetMapping
  public Twin.State state(@PathVariable String deviceId) {
    return twin.state(deviceId);
  }
}
