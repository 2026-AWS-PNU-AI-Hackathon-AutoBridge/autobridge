package io.autobridge.api.device;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import io.autobridge.api.Contracts;
import io.autobridge.api.aws.ShadowClient;
import io.autobridge.api.device.DeviceRepository.SeriesPoint;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import software.amazon.awssdk.services.iotdataplane.IotDataPlaneClient;

/** C1~C4 · C6 · C7 · E7 응답을 openapi.public.json 스키마로 검사한다. */
@Tag("contract")
class DeviceResponseContractTest {
  private final DeviceRepository devices = Mockito.mock(DeviceRepository.class);
  private final DeviceService service = new DeviceService(devices, TestProps.props());
  private final ShadowClient shadows =
      new ShadowClient(Mockito.mock(IotDataPlaneClient.class), TestJson.JSON, TestProps.props());
  private final TwinService twin =
      new TwinService(devices, shadows, TestJson.JSON, TestProps.meters("dev_123"));

  private Twin.State putTwin(String volt) throws Exception {
    var state = twin.update("dev_123", TestJson.read("{'volt': " + volt + "}", Twin.Update.class));
    Contracts.assertResponse("C4", "put", "/v1/twin/{deviceId}", 200, state);
    return state;
  }

  private double shadowVolt() {
    return shadows.get("dev_123", "twin").desired().path("volt").asDouble();
  }

  @Test
  void twinStateMatchesContract() throws Exception {
    Mockito.when(devices.latestTelemetryOrNull("dev_123"))
        .thenReturn(DeviceServiceTest.telemetry(System.currentTimeMillis(), false));
    putTwin("230.0");
    assertEquals(230.0, shadowVolt());
    Contracts.assertResponse("C7", "get", "/v1/twin/{deviceId}", 200, twin.state("dev_123"));
  }

  @Test
  void firstAndNegativeVoltBeforeMeasurementMatchContract() throws Exception {
    assertNull(putTwin("230.0").reported());
    assertEquals(230.0, shadowVolt());
    assertNull(putTwin("-12.5").reported());
    assertEquals(-12.5, shadowVolt());
  }

  @Test
  void explicitNullKeepsExistingDesiredAndMatchesContract() throws Exception {
    shadows.updateDesired("dev_123", "twin", Map.of("volt", 231.0));
    var state = putTwin("null");
    assertEquals(231.0, state.desired().volt());
    assertEquals(231.0, shadowVolt());
    assertNull(state.reported());
  }

  @Test
  void deviceListReadingAndHistoryMatchContract() throws Exception {
    var device = DeviceServiceTest.device("dev_123");
    Mockito.when(devices.get("dev_123")).thenReturn(device);
    Mockito.when(devices.find("dev_123")).thenReturn(Optional.of(device));
    Mockito.when(devices.bySite("main")).thenReturn(List.of(device));
    Mockito.when(devices.latestTelemetryOrNull("dev_123"))
        .thenReturn(DeviceServiceTest.telemetry(System.currentTimeMillis(), false));
    Mockito.when(devices.series(Mockito.eq("dev_123"), Mockito.eq("volt"), Mockito.anyLong()))
        .thenReturn(List.of(new SeriesPoint(BigDecimal.valueOf(1_000), new BigDecimal("220.8"))));

    Contracts.assertResponse("C1", "get", "/v1/devices", 200, service.list("main"));
    Contracts.assertResponse(
        "C2", "get", "/v1/devices/{deviceId}/points", 200, service.latestReading("dev_123"));
    for (var range : List.of("30s", "30m", "24h"))
      Contracts.assertResponse(
          "C3",
          "get",
          "/v1/devices/{deviceId}/history",
          200,
          service.history("dev_123", "volt", range));
    Contracts.assertResponse(
        "C6",
        "put",
        "/v1/devices/{deviceId}/location",
        200,
        service.saveLocation("dev_123", new DeviceRequests.LocationUpdate("3F", 0.5, 0.25)));
    Contracts.assertResponse(
        "E7",
        "post",
        "/v1/devices/{deviceId}/alarm-ack",
        200,
        service.acknowledgeAlarm("dev_123", new DeviceRequests.AlarmAckRequest("현장 확인"), "usr_1"));
  }

  /** 측정 전 설비(telemetry 없음)는 lastSeen · latest가 null이다. 저장된 위치 · 경보 확인은 그대로 보인다. */
  @Test
  void deviceWithoutTelemetryMatchesContract() throws Exception {
    var stored =
        TestJson.read(
            "{'deviceId': 'dev_123', 'name': 'PM-01', 'site': 'main', 'floor': '3F', 'vendor': 'LS',"
                + " 'model': 'GIMAC', 'transport': 'modbus_tcp', 'profileId': 'prof_ls',"
                + " 'profileVersion': 2, 'fromCache': true,"
                + " 'location': {'floor': '3F', 'x': 0.5, 'y': 0.25},"
                + " 'alarmAck': {'by': 'usr_1', 'at': '2026-11-21T05:00:00Z', 'note': null}}",
            Device.class);
    Mockito.when(devices.bySite("main")).thenReturn(List.of(stored));
    var list = service.list("main");
    var item = list.items().getFirst();
    assertEquals(DeviceStatus.OFFLINE, item.status());
    assertEquals(new Device.Location("3F", 0.5, 0.25), item.location());
    assertEquals("usr_1", item.alarmAck().by());
    Contracts.assertResponse("C1", "get", "/v1/devices", 200, list);
  }
}
