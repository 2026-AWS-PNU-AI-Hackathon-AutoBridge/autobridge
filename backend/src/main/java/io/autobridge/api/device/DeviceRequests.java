package io.autobridge.api.device;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** 설비 API 요청 본문 (계약 LocationUpdate · AlarmAckRequest). */
public final class DeviceRequests {
  private DeviceRequests() {}

  public static final int MAX_NOTE = 500;

  /** C6 — floor는 빈 글자가 아니고 x · y는 0~1. */
  public record LocationUpdate(
      @NotBlank String floor,
      @NotNull @DecimalMin("0") @DecimalMax("1") Double x,
      @NotNull @DecimalMin("0") @DecimalMax("1") Double y) {
    Device.Location location() {
      return new Device.Location(floor, x, y);
    }
  }

  /** E7 — 메모만 선택. */
  public record AlarmAckRequest(@Size(max = MAX_NOTE) String note) {
    public static final AlarmAckRequest EMPTY = new AlarmAckRequest(null);
  }
}
