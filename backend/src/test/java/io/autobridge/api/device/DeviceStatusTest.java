package io.autobridge.api.device;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class DeviceStatusTest {
  private static final Telemetry.Alarms QUIET = new Telemetry.Alarms(false, false, false);

  @Test
  void statusFollowsLastSeenAgeAndAlarmBits() {
    long now = 100_000;
    assertEquals(DeviceStatus.ONLINE, DeviceStatus.of(now - 5_000, QUIET, now));
    assertEquals(DeviceStatus.DELAYED, DeviceStatus.of(now - 5_001, QUIET, now));
    assertEquals(DeviceStatus.DELAYED, DeviceStatus.of(now - 15_000, QUIET, now));
    assertEquals(DeviceStatus.OFFLINE, DeviceStatus.of(now - 15_001, QUIET, now));
    assertEquals(DeviceStatus.OFFLINE, DeviceStatus.of(null, null, now));
    var thd = new Telemetry.Alarms(null, null, true);
    assertEquals(DeviceStatus.ALARM, DeviceStatus.of(now - 6_000, thd, now));
    assertEquals(DeviceStatus.OFFLINE, DeviceStatus.of(now - 20_000, thd, now));
    assertEquals("delayed", DeviceStatus.DELAYED.value());
  }

  @Test
  void onlineMeansTelemetryWithinFifteenSeconds() {
    long now = 100_000;
    var fresh =
        new Telemetry("d", null, now - 15_000L, 1, null, null, null, null, null, null, null, null);
    var stale =
        new Telemetry("d", null, now - 15_001L, 1, null, null, null, null, null, null, null, null);
    assertTrue(DeviceStatus.online(fresh, now));
    assertFalse(DeviceStatus.online(stale, now));
    assertFalse(DeviceStatus.online(null, now));
  }
}
