package io.autobridge.api.device;

import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

/** C1 설비 status — 마지막 telemetry(lastSeen)로 계산한다. 저장하지 않는다. */
public enum DeviceStatus {
  ONLINE,
  DELAYED,
  ALARM,
  OFFLINE;

  public static final long DELAYED_MS = 5_000;
  public static final long OFFLINE_MS = 15_000;

  @JsonValue
  public String value() {
    return name().toLowerCase(Locale.ROOT);
  }

  /** 15초 넘게(또는 한 번도) 안 왔으면 offline, 경보 비트가 하나라도 켜져 있으면 alarm, 5초 넘으면 delayed, 그 밖은 online. */
  public static DeviceStatus of(Long lastSeenMs, Telemetry.Alarms alarms, long nowMs) {
    if (lastSeenMs == null || nowMs - lastSeenMs > OFFLINE_MS) return OFFLINE;
    if (alarms != null && alarms.any()) return ALARM;
    if (nowMs - lastSeenMs > DELAYED_MS) return DELAYED;
    return ONLINE;
  }

  /** 마지막 telemetry가 OFFLINE_MS 안에 왔는지 (제어 승인 전 확인). */
  public static boolean online(Telemetry latest, long nowMs) {
    return latest != null && latest.tsMs() != null && nowMs - latest.tsMs() <= OFFLINE_MS;
  }
}
