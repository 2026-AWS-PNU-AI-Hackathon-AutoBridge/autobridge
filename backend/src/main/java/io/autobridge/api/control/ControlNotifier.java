package io.autobridge.api.control;

import io.autobridge.api.common.Ids;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.control.ControlTypes.Request;
import io.autobridge.api.control.ControlTypes.Status;
import io.autobridge.api.device.Device;
import io.autobridge.api.device.DeviceRepository;
import io.autobridge.api.notification.Notification;
import io.autobridge.api.notification.NotificationRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * E5 제어 알림 — E4 승인 · 거절이 끝나면 control_approved · control_rejected 1건. 알림 쓰기가 실패해도 결정은 그대로 둔다(로그만).
 */
@Component
public class ControlNotifier {
  private static final Logger log = LoggerFactory.getLogger(ControlNotifier.class);
  static final String LINK_SCREEN = "control";
  private final NotificationRepository notifications;
  private final ControlRepository requests;
  private final DeviceRepository devices;
  private final String site;

  public ControlNotifier(
      NotificationRepository notifications,
      ControlRepository requests,
      DeviceRepository devices,
      AutobridgeProperties properties) {
    this.notifications = notifications;
    this.requests = requests;
    this.devices = devices;
    this.site = properties.site();
  }

  /** E4 결과 status(rejected · executing …) → 알림. 승인 뒤 상태는 모두 control_approved. */
  public void decided(String requestId, Status status) {
    if (status == null) return;
    try {
      var item = requests.get(requestId);
      if (item == null) return;
      notifications.put(
          site,
          build(
              item,
              status == Status.REJECTED,
              deviceName(item.deviceId()),
              ControlRepository.now()));
    } catch (RuntimeException failed) {
      log.warn("제어 알림을 쓰지 못함 ({})", requestId, failed);
    }
  }

  static Notification build(Request item, boolean rejected, String name, String ts) {
    String command =
        item.command() != null && item.command().name() != null ? item.command().name() : "제어";
    return new Notification(
        Ids.next("ntf_"),
        ts,
        rejected ? Notification.Type.CONTROL_REJECTED : Notification.Type.CONTROL_APPROVED,
        item.deviceId(),
        null,
        name + " · 제어 " + (rejected ? "거절" : "승인") + ": " + command,
        rejected ? "관리자가 제어 제안을 거절했습니다." : "관리자가 제어 제안을 승인해 설비에 쓰기를 보냈습니다.",
        LINK_SCREEN);
  }

  private String deviceName(String deviceId) {
    if (deviceId == null) return "설비";
    try {
      return devices.find(deviceId).map(Device::name).orElse(deviceId);
    } catch (RuntimeException unavailable) {
      return deviceId;
    }
  }
}
