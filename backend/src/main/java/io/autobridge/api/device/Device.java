package io.autobridge.api.device;

import com.fasterxml.jackson.annotation.JsonInclude;
import tools.jackson.databind.JsonNode;

/**
 * autobridge_devices 항목. B3 승인 · F4 연결이 만들고, C6 · E7이 location · alarmAck 칸을 고친다.
 *
 * <p>location · alarmAck는 모양이 틀린 옛 항목이 있어도 목록 전체가 깨지지 않게 트리로 읽고, 화면에 줄 때 {@link #location()} ·
 * {@link #alarmAck()}로 모양을 확인한다.
 */
public record Device(
    String deviceId,
    String name,
    String site,
    String floor,
    String vendor,
    String model,
    String transport,
    String profileId,
    Integer profileVersion,
    Boolean fromCache,
    @JsonInclude(JsonInclude.Include.NON_NULL) JsonNode location,
    @JsonInclude(JsonInclude.Include.NON_NULL) JsonNode alarmAck) {

  /** 평면도 위 위치 (x · y는 0~1 비율). */
  public record Location(String floor, double x, double y) {}

  /** 경보 확인 (누가 · 언제 · 메모). */
  public record AlarmAck(String by, String at, String note) {}

  /** 새 설비 (위치 · 경보 확인 없음). */
  public static Device registered(
      String deviceId,
      String name,
      String site,
      String floor,
      String vendor,
      String model,
      String transport,
      String profileId,
      int profileVersion,
      boolean fromCache) {
    return new Device(
        deviceId,
        name,
        site,
        floor,
        vendor,
        model,
        transport,
        profileId,
        profileVersion,
        fromCache,
        null,
        null);
  }

  /** 확정 프로파일이 있는 설비인지. */
  public boolean confirmed() {
    return profileId != null && !profileId.isBlank() && profileVersion != null;
  }

  /** 저장된 location이 {floor, x, y} 모양이면 그 값, 아니면 null. */
  public Location locationOrNull() {
    if (location == null
        || !location.path("floor").isString()
        || !location.path("x").isNumber()
        || !location.path("y").isNumber()) return null;
    return new Location(
        location.get("floor").stringValue(),
        location.get("x").doubleValue(),
        location.get("y").doubleValue());
  }

  /** 저장된 alarmAck가 {by, at} 모양이면 {by, at, note}, 아니면 null. */
  public AlarmAck alarmAckOrNull() {
    if (alarmAck == null || !alarmAck.path("by").isString() || !alarmAck.path("at").isString())
      return null;
    var note = alarmAck.path("note");
    return new AlarmAck(
        alarmAck.get("by").stringValue(),
        alarmAck.get("at").stringValue(),
        note.isString() ? note.stringValue() : null);
  }
}
