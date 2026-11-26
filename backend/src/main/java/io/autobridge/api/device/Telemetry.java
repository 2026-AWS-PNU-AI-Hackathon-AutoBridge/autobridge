package io.autobridge.api.device;

/**
 * autobridge_telemetry 항목 (게이트웨이가 쓰는 Telemetry 메시지). 숫자 칸은 계측값 그대로라 정수 · 소수가 섞일 수 있어 Number로 둔다.
 */
public record Telemetry(
    String deviceId,
    String ts,
    Long tsMs,
    Number volt,
    Number curr,
    Number powerKw,
    Number energyKwh,
    Number pf,
    Number freqHz,
    Alarms alarms,
    String status,
    Number profileVersion) {

  /** 30527번 상태 칸의 경보 세 가지. */
  public record Alarms(Boolean pf, Boolean freq, Boolean thd) {
    public boolean any() {
      return Boolean.TRUE.equals(pf) || Boolean.TRUE.equals(freq) || Boolean.TRUE.equals(thd);
    }
  }
}
