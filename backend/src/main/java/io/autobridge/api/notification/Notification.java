package io.autobridge.api.notification;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import java.util.List;
import java.util.Locale;

/** 알림 (계약 NotificationList 한 줄). AI(경보 · 진단 · 작업)와 backend(제어 결정)가 autobridge_notifications에 쓴다. */
public record Notification(
    String notificationId,
    String ts,
    Type type,
    String deviceId,
    String jobId,
    String title,
    String body,
    String linkScreen) {

  /** 알림 종류 (계약 enum). backend는 CONTROL_APPROVED · CONTROL_REJECTED만 쓴다. */
  public enum Type {
    ALARM,
    APPROVAL,
    JOB_DONE,
    JOB_FAILED,
    CONTROL_APPROVED,
    CONTROL_REJECTED;

    @JsonValue
    public String value() {
      return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static Type of(String value) {
      return valueOf(value.toUpperCase(Locale.ROOT));
    }
  }

  /** E5 응답. */
  public record Page(List<Notification> items) {}
}
