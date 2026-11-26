package io.autobridge.api.device;

import java.math.BigDecimal;
import java.util.List;

/** 설비 API 응답 모양 (계약 DeviceList · Reading · History · DeviceLocation · AlarmAckResult). */
public final class DeviceViews {
  private DeviceViews() {}

  /** C1. */
  public record DeviceList(List<Item> items) {}

  /** C1 한 줄 — status · lastSeen · latest는 마지막 telemetry로 계산한 값. */
  public record Item(
      String deviceId,
      String name,
      String site,
      String floor,
      String vendor,
      String model,
      String transport,
      String profileId,
      Integer profileVersion,
      DeviceStatus status,
      String lastSeen,
      Latest latest,
      boolean fromCache,
      Device.Location location,
      Device.AlarmAck alarmAck) {}

  public record Latest(Number volt, String ts) {}

  /** C2 — 최신 계측 한 줄. */
  public record Reading(
      String deviceId,
      String ts,
      Number volt,
      Number curr,
      Number powerKw,
      Number energyKwh,
      Number pf,
      Number freqHz,
      Telemetry.Alarms alarms,
      String status,
      Number profileVersion) {
    static Reading of(String deviceId, Telemetry telemetry) {
      return new Reading(
          deviceId,
          telemetry.ts(),
          telemetry.volt(),
          telemetry.curr(),
          telemetry.powerKw(),
          telemetry.energyKwh(),
          telemetry.pf(),
          telemetry.freqHz(),
          telemetry.alarms(),
          telemetry.status(),
          telemetry.profileVersion());
    }
  }

  /** C3 — series는 [tsMs, 값] 쌍. */
  public record History(
      String deviceId, String point, String unit, String range, List<List<BigDecimal>> series) {}

  /** C6. */
  public record DeviceLocation(String deviceId, Device.Location location) {}

  /** E7. */
  public record AlarmAckResult(String deviceId, Device.AlarmAck alarmAck) {}
}
