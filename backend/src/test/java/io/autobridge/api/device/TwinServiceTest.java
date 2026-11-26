package io.autobridge.api.device;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.aws.ShadowClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.support.TestValidation;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import software.amazon.awssdk.services.iotdataplane.IotDataPlaneClient;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;

class TwinServiceTest {
  private static final Twin.Alarms QUIET = new Twin.Alarms(false, false, false);
  private static final Twin.Alarms PF = new Twin.Alarms(true, false, false);
  private final DeviceRepository devices = Mockito.mock(DeviceRepository.class);
  private final MeterShadow shadows = new MeterShadow();
  private final TwinService service = service(TestProps.meters("dev_meter", "dev_123"));

  /** 메모리 Shadow + 가상 미터가 알린 twin reported (ai meter/main.apply_shadow 모양). */
  static final class MeterShadow extends ShadowClient {
    JsonNode reported;

    MeterShadow() {
      super(Mockito.mock(IotDataPlaneClient.class), TestJson.JSON, TestProps.props());
    }

    @Override
    public State get(String deviceId, String name) {
      var state = super.get(deviceId, name);
      return new State(state.desired(), reported != null ? reported : state.reported());
    }
  }

  private TwinService service(AutobridgeProperties properties) {
    return new TwinService(devices, shadows, TestJson.JSON, properties);
  }

  private static Twin.Update update(String json) {
    return TestJson.read(json, Twin.Update.class);
  }

  private static Twin.Desired desired(double volt, Twin.Alarms alarms, int bits) {
    return new Twin.Desired(volt, alarms, bits, 0, Twin.Comm.NORMAL);
  }

  private JsonNode shadowDesired() {
    return shadows.get("dev_123", "twin").desired();
  }

  private void telemetry(double volt) {
    Mockito.when(devices.latestTelemetryOrNull("dev_123"))
        .thenReturn(
            new Telemetry(
                "dev_123",
                null,
                1L,
                volt,
                null,
                null,
                null,
                null,
                null,
                new Telemetry.Alarms(false, false, false),
                "ok",
                1));
  }

  private void meterReports(double volt, int bits, Double base, String comm) {
    var reported = TestJson.object("{'appliedAt': '2026-11-21T05:10:03Z'}");
    reported.put("volt", volt);
    reported.set("alarms", TestJson.tree(Twin.Alarms.of(bits)));
    reported.put("alarmBits", bits);
    if (base != null) reported.put("baseVolt", base);
    if (comm != null) reported.put("comm", comm);
    shadows.reported = reported;
  }

  @Test
  void updateWritesFullDesiredAndKeepsAlarmBits() {
    telemetry(220.9);
    shadows.updateDesired("dev_123", "twin", Map.of("alarms", Map.of("pf", true)));

    var state = service.update("dev_123", update("{'volt': 230}"));

    assertEquals(desired(230.0, PF, 8), state.desired());
    assertEquals(TestJson.tree(desired(230.0, PF, 8)), shadowDesired());
    assertEquals(QUIET, state.reported().alarms());
    assertNull(state.reported().baseVolt());
    Mockito.verify(devices).get("dev_123");
  }

  @Test
  void alarmBitsAndRampAreWrittenAndBitsDecideAlarms() {
    // pf · freq + 0번 비트(경보 칸 밖)
    var state =
        service.update("dev_123", update("{'volt': 231.5, 'alarmBits': 25, 'rampMs': 5000}"));

    var expected =
        new Twin.Desired(231.5, new Twin.Alarms(true, true, false), 25, 5000, Twin.Comm.NORMAL);
    assertEquals(expected, state.desired());
    assertEquals(TestJson.tree(expected), shadowDesired());
    // 다음 PUT에 alarmBits가 없으면 그대로, rampMs는 그 PUT의 값(없으면 0)
    var next = service.update("dev_123", update("{'volt': null}"));
    assertEquals(desired(231.5, new Twin.Alarms(true, true, false), 25), next.desired());
    // alarmBits 0이면 모두 끔
    assertEquals(
        desired(231.5, QUIET, 0), service.update("dev_123", update("{'alarmBits': 0}")).desired());
  }

  @Test
  void resetReturnsToBaseVoltAndClearsBits() {
    shadows.updateDesired("dev_123", "twin", new Twin.Desired(240.0, PF, 8, 0, Twin.Comm.NO_DATA));
    // reset이면 volt는 무시, rampMs는 씀
    var body = update("{'reset': true, 'volt': 999.0, 'rampMs': 2000}");

    // 가상 미터가 baseVolt를 알리기 전이면 409
    assertEquals(
        "CONFLICT", assertThrows(ApiException.class, () -> service.update("dev_123", body)).code());

    meterReports(224.0, 8, 220.9, null);
    var state = service.update("dev_123", body);
    assertEquals(new Twin.Desired(220.9, QUIET, 0, 2000, Twin.Comm.NORMAL), state.desired());
    assertEquals(220.9, state.reported().baseVolt());
    assertEquals("2026-11-21T05:10:03Z", state.reported().appliedAt());
  }

  @Test
  void commIsWrittenKeptAndShownInState() {
    meterReports(220.9, 0, 220.9, null);

    var state = service.update("dev_123", update("{'comm': 'no_response'}"));

    var expected = new Twin.Desired(220.9, QUIET, 0, 0, Twin.Comm.NO_RESPONSE);
    assertEquals(expected, state.desired());
    assertEquals(TestJson.tree(expected), shadowDesired());
    assertEquals("no_response", shadowDesired().path("comm").asString());
    // 다음 PUT에 comm이 없으면 이전 값 유지
    assertEquals(
        Twin.Comm.NO_RESPONSE,
        service.update("dev_123", update("{'volt': 225.0}")).desired().comm());
    // C7도 desired.comm을 돌려줌, reported.comm은 가상 미터가 알리기 전이면 null
    var shown = service.state("dev_123");
    assertEquals(Twin.Comm.NO_RESPONSE, shown.desired().comm());
    assertNull(shown.reported().comm());
    assertEquals(
        Twin.Comm.NORMAL, service.update("dev_123", update("{'comm': 'normal'}")).desired().comm());
  }

  @Test
  void reportedCommComesFromTheMeter() {
    meterReports(220.9, 0, null, "no_data");

    var state = service.state("dev_123");

    assertEquals("no_data", state.reported().comm());
    // desired가 없으면 지금 값을 목표로 — comm도 지금 값
    assertEquals(Twin.Comm.NO_DATA, state.desired().comm());
  }

  @Test
  void stateShowsDesiredOrMeasuredValue() {
    // 아직 아무 값도 없으면 409
    assertEquals(
        "CONFLICT", assertThrows(ApiException.class, () -> service.state("dev_123")).code());
    meterReports(221.0, 64, 220.9, null);
    var measured = service.state("dev_123");
    assertEquals(desired(221.0, new Twin.Alarms(false, false, true), 64), measured.desired());
    assertEquals(64, measured.reported().alarmBits());
    // 첫 desired의 경보 비트는 기존 desired가 없으므로 0 (C4는 경보를 몰래 켜지 않음)
    service.update("dev_123", update("{'volt': 230.0}"));
    var state = service.state("dev_123");
    assertEquals(desired(230.0, QUIET, 0), state.desired());
    assertEquals(220.9, state.reported().baseVolt());
  }

  @Test
  void oldDesiredWithoutAlarmBitsIsReadFromAlarms() {
    shadows.updateDesired("dev_123", "twin", Map.of("volt", 225.0, "alarms", Map.of("thd", true)));
    var state = service.state("dev_123");
    assertEquals(desired(225.0, new Twin.Alarms(false, false, true), 64), state.desired());
  }

  @Test
  void negativeAndFirstVoltBeforeAnyMeasurementAreWritten() {
    var state = service.update("dev_123", update("{'volt': -5.5}"));

    assertEquals(-5.5, shadowDesired().path("volt").asDouble());
    assertEquals(-5.5, state.desired().volt());
    assertNull(state.reported());
  }

  @Test
  void explicitOrMissingNullKeepsDesiredThenMeasuredVolt() {
    telemetry(220.9);
    assertEquals(220.9, service.update("dev_123", update("{'volt': null}")).desired().volt());
    assertEquals(220.9, shadowDesired().path("volt").asDouble());

    shadows.updateDesired("dev_123", "twin", Map.of("volt", 231.0));
    assertEquals(231.0, service.update("dev_123", update("{}")).desired().volt());
    assertEquals(231.0, shadowDesired().path("volt").asDouble());
  }

  @Test
  void wildcardTreatsEveryDeviceAsVirtualMeter() {
    var local = service(TestProps.meters("*"));

    var state = local.update("dev_from_approval", update("{'volt': 225}"));

    assertEquals(225.0, state.desired().volt());
    var other = service(TestProps.meters("dev_meter"));
    var error =
        assertThrows(
            ApiException.class, () -> other.update("dev_from_approval", update("{'volt': 1}")));
    assertEquals(409, error.status().value());
  }

  @Test
  void explicitNullWithoutAnyVoltIsConflictAndWritesNothing() {
    var error =
        assertThrows(ApiException.class, () -> service.update("dev_123", update("{'volt': null}")));
    assertEquals(409, error.status().value());
    assertTrue(shadows.get("dev_123", "twin").empty());
  }

  @Test
  void nonVirtualMeterIsConflict() {
    for (var setting :
        new AutobridgeProperties[] {TestProps.props(), TestProps.meters("dev_meter")}) {
      var general = service(setting);
      assertEquals(
          "CONFLICT",
          assertThrows(ApiException.class, () -> general.update("dev_123", update("{'volt': 230}")))
              .code());
      assertEquals(
          "CONFLICT", assertThrows(ApiException.class, () -> general.state("dev_123")).code());
    }
    assertTrue(shadows.get("dev_123", "twin").empty());
  }

  /** 계약 밖 값 — 타입이 틀리면 본문을 읽을 때, 범위가 틀리면 @Valid에서 400 (서비스에 닿지 않음). */
  @Test
  void badInputIsRejectedBeforeTheService() {
    for (var bad :
        new String[] {
          "{'volt': 'x'}",
          "{'alarmBits': 1.5}",
          "{'alarmBits': 4294967296}",
          "{'rampMs': 'fast'}",
          "{'reset': 'yes'}",
          "{'reset': 1}",
          "{'comm': 'offline'}",
          "{'comm': 1}"
        }) assertThrows(JacksonException.class, () -> update(bad), bad);
    assertEquals(Set.of("alarmBits"), TestValidation.invalid(update("{'alarmBits': 65536}")));
    assertEquals(Set.of("alarmBits"), TestValidation.invalid(update("{'alarmBits': -1}")));
    assertEquals(Set.of("rampMs"), TestValidation.invalid(update("{'rampMs': 600001}")));
    assertEquals(Set.of(), TestValidation.invalid(update("{'volt': 230, 'alarmBits': 65535}")));
  }
}
