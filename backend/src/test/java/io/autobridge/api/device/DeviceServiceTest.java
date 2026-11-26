package io.autobridge.api.device;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.device.DeviceRepository.SeriesPoint;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.support.TestValidation;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

class DeviceServiceTest {
  private final DeviceRepository devices = Mockito.mock(DeviceRepository.class);
  private final DeviceService service = new DeviceService(devices, TestProps.props());

  static Device device(String deviceId) {
    return Device.registered(
        deviceId,
        "PM-01",
        "main",
        "3F",
        "LS ELECTRIC",
        "GIMAC1000",
        "modbus_tcp",
        "prof_ls",
        2,
        false);
  }

  static Telemetry telemetry(long tsMs, boolean alarm) {
    return TestJson.read(
        "{'deviceId': 'dev_123', 'ts': '%s', 'tsMs': %d, 'volt': 220.9, 'curr': 1.2, 'powerKw': 0.5,"
                .formatted(Instant.ofEpochMilli(tsMs), tsMs)
            + " 'energyKwh': 10, 'pf': 0.97, 'freqHz': 60, 'status': 'ok', 'profileVersion': 2,"
            + " 'alarms': {'pf': %s, 'freq': false, 'thd': false}, 'ttl': 1}".formatted(alarm),
        Telemetry.class);
  }

  @Test
  void latestReadingOmitsStorageMetadata() {
    Mockito.when(devices.latestTelemetryOrNull("dev_123"))
        .thenReturn(telemetry(System.currentTimeMillis(), false));

    var result = TestJson.tree(service.latestReading("dev_123"));

    assertEquals("dev_123", result.path("deviceId").asString());
    assertEquals(220.9, result.path("volt").asDouble());
    assertFalse(result.has("ttl"));
    assertFalse(result.has("tsMs"));
    Mockito.verify(devices).get("dev_123");
  }

  @Test
  void latestReadingWithoutTelemetryIsNotFound() {
    assertEquals(
        "NOT_FOUND",
        assertThrows(ApiException.class, () -> service.latestReading("dev_123")).code());
  }

  @Test
  void listComputesStatusAndLatestFromTelemetry() {
    Mockito.when(devices.bySite("main"))
        .thenReturn(List.of(device("dev_123"), device("dev_silent")));
    Mockito.when(devices.latestTelemetryOrNull("dev_123"))
        .thenReturn(telemetry(System.currentTimeMillis(), true));

    var items = service.list(null).items();

    assertEquals(DeviceStatus.ALARM, items.get(0).status());
    assertEquals(new DeviceViews.Latest(220.9, items.get(0).lastSeen()), items.get(0).latest());
    assertEquals(DeviceStatus.OFFLINE, items.get(1).status());
    assertNull(items.get(1).lastSeen());
    assertEquals("alarm", TestJson.tree(items.get(0)).path("status").asString());
  }

  @Test
  void historyKeepsRawPointsFor30sAndAveragesBuckets() {
    Mockito.when(devices.get("dev_123")).thenReturn(device("dev_123"));
    var rows =
        List.of(
            new SeriesPoint(BigDecimal.valueOf(20_000), new BigDecimal("1")),
            new SeriesPoint(BigDecimal.valueOf(25_000), new BigDecimal("2")),
            new SeriesPoint(BigDecimal.valueOf(31_000), new BigDecimal("5")));
    Mockito.when(devices.series(Mockito.eq("dev_123"), Mockito.eq("powerKw"), Mockito.anyLong()))
        .thenReturn(rows);

    var raw = service.history("dev_123", "power_kw", "30s");
    assertEquals("kW", raw.unit());
    assertEquals(3, raw.series().size());

    var averaged = service.history("dev_123", "power_kw", "30m").series();
    assertEquals(2, averaged.size()); // 10초 구간
    assertEquals(0, new BigDecimal("1.5").compareTo(averaged.get(0).get(1)));
    assertEquals(BigDecimal.valueOf(30_000), averaged.get(1).get(0));

    var day = service.history("dev_123", "power_kw", "24h").series();
    assertEquals(1, day.size()); // 1분 구간
    assertEquals(0, new BigDecimal("2.6667").compareTo(day.get(0).get(1)));
    service.history("dev_123", "power_kw", "24h"); // 30초 안이면 다시 읽지 않음
    Mockito.verify(devices, Mockito.times(3))
        .series(Mockito.eq("dev_123"), Mockito.eq("powerKw"), Mockito.anyLong());

    var bad = assertThrows(ApiException.class, () -> service.history("dev_123", "freq", "30s"));
    assertEquals("VALIDATION_FAILED", bad.code());
    assertEquals(
        "VALIDATION_FAILED",
        assertThrows(ApiException.class, () -> service.history("dev_123", "volt", null)).code());
  }

  @Test
  void locationAndAlarmAckRequestsAreValidated() {
    assertEquals(
        Set.of("floor", "x", "y"),
        TestValidation.invalid(new DeviceRequests.LocationUpdate(" ", 1.5, -0.1)));
    assertEquals(
        Set.of(), TestValidation.invalid(new DeviceRequests.LocationUpdate("3F", 0.0, 1.0)));
    assertEquals(
        Set.of("note"),
        TestValidation.invalid(new DeviceRequests.AlarmAckRequest("가".repeat(501))));

    var saved = service.saveLocation("dev_123", new DeviceRequests.LocationUpdate("3F", 0.25, 1.0));
    Mockito.verify(devices).setLocation("dev_123", new Device.Location("3F", 0.25, 1.0));
    assertEquals(
        TestJson.tree("{'deviceId': 'dev_123', 'location': {'floor': '3F', 'x': 0.25, 'y': 1.0}}"),
        TestJson.tree(saved));

    var ack = service.acknowledgeAlarm("dev_123", DeviceRequests.AlarmAckRequest.EMPTY, "usr_1");
    assertEquals("usr_1", ack.alarmAck().by());
    assertNull(ack.alarmAck().note());
    Mockito.verify(devices).setAlarmAck("dev_123", ack.alarmAck());
  }

  @Test
  void storedLocationAndAckMustHaveTheirShape() {
    var device =
        TestJson.read(
            "{'deviceId': 'd', 'location': {'floor': '1F', 'x': 'a', 'y': 0},"
                + " 'alarmAck': {'by': 'u', 'at': '2026-11-21T00:00:00Z'}}",
            Device.class);
    assertNull(device.locationOrNull());
    assertEquals(new Device.AlarmAck("u", "2026-11-21T00:00:00Z", null), device.alarmAckOrNull());
  }
}
