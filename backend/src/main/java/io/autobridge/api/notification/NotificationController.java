package io.autobridge.api.notification;

import io.autobridge.api.config.AutobridgeProperties;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** 알림 목록 (E5). */
@RestController
public class NotificationController {
  private final NotificationRepository notifications;
  private final String site;

  public NotificationController(
      NotificationRepository notifications, AutobridgeProperties properties) {
    this.notifications = notifications;
    this.site = properties.site();
  }

  @GetMapping("/v1/notifications")
  public Notification.Page notifications() {
    return new Notification.Page(notifications.recent(site));
  }
}
