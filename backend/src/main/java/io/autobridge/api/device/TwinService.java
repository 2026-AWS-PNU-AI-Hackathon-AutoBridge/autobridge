package io.autobridge.api.device;

import io.autobridge.api.aws.ShadowClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.config.AutobridgeProperties;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 가상 미터 조작(C4) · 상태(C7). twin Shadow의 desired(ShadowTwinDesired: 전압 · 경보 비트 · 30527번 칸 값 · 램프 ·
 * 통신)를 쓴다.
 *
 * <p>IoT Shadow는 desired를 합쳐 저장하므로 desired는 항상 다섯 칸(volt · alarms · alarmBits · rampMs · comm)을 모두
 * 쓴다. 앞서 쓴 alarmBits가 남지 않게 하려는 것이다. comm은 요청에 없으면 이전 값(없으면 normal), reset이면 normal.
 */
@Service
public class TwinService {
  static final String SHADOW = "twin";
  private final DeviceRepository devices;
  private final ShadowClient shadows;
  private final JsonMapper json;
  private final AutobridgeProperties properties;

  public TwinService(
      DeviceRepository devices,
      ShadowClient shadows,
      JsonMapper json,
      AutobridgeProperties properties) {
    this.devices = devices;
    this.shadows = shadows;
    this.json = json;
    this.properties = properties;
  }

  /**
   * C4. volt가 수면 그 값(음수 포함, 첫 계측 전에도), null이면 기존 desired 전압, 없으면 계측 전압을 유지한다. alarmBits가 null이면 기존
   * 값(없으면 기존 alarms에서 만든 값)을 유지한다. reset=true면 기준 전압(reported.baseVolt) · 경보 비트 0. 쓸 전압이 없으면 409.
   */
  public Twin.State update(String deviceId, Twin.Update input) {
    meter(deviceId);
    var current = shadows.get(deviceId, SHADOW);
    JsonNode previous = current.desired();
    var reported = measured(deviceId, current);
    boolean reset = Boolean.TRUE.equals(input.reset());
    Double volt;
    Integer bits = input.alarmBits();
    if (reset) {
      var twin = current.reported();
      if (twin == null || !twin.path("baseVolt").isNumber())
        throw ApiException.conflict("No base voltage: meter has not reported baseVolt");
      volt = twin.get("baseVolt").doubleValue();
      bits = 0;
    } else {
      volt = input.volt();
      if (volt == null && previous != null && previous.path("volt").isNumber())
        volt = previous.get("volt").doubleValue();
      if (volt == null && reported != null) volt = reported.volt().doubleValue();
      if (bits == null) bits = previousBits(previous);
    }
    if (volt == null)
      throw ApiException.conflict("No voltage to keep: meter has not reported any value");
    var comm =
        reset ? Twin.Comm.NORMAL : input.comm() != null ? input.comm() : previousComm(previous);
    var desired =
        new Twin.Desired(
            volt, Twin.Alarms.of(bits), bits, input.rampMs() == null ? 0 : input.rampMs(), comm);
    var after = reported(shadows.updateDesired(deviceId, SHADOW, desired).reported());
    return new Twin.State(desired, after == null ? reported : after);
  }

  /** C7. desired가 없으면 지금 값(reported, 없으면 telemetry)을 목표로 보여 주고, 둘 다 없으면 409. */
  public Twin.State state(String deviceId) {
    meter(deviceId);
    var current = shadows.get(deviceId, SHADOW);
    var reported = measured(deviceId, current);
    var previous = current.desired();
    Twin.Desired desired = null;
    if (previous != null && previous.path("volt").isNumber()) {
      int bits = previousBits(previous);
      var ramp = previous.path("rampMs");
      desired =
          new Twin.Desired(
              previous.get("volt").doubleValue(),
              Twin.Alarms.of(bits),
              bits,
              ramp.isNumber() ? ramp.intValue() : 0,
              previousComm(previous));
    } else if (reported != null) {
      var comm = Twin.Comm.orNull(reported.comm());
      desired =
          new Twin.Desired(
              reported.volt().doubleValue(),
              reported.alarms(),
              reported.alarmBits(),
              0,
              comm == null ? Twin.Comm.NORMAL : comm);
    }
    if (desired == null) throw ApiException.conflict("Virtual meter has not reported any value");
    return new Twin.State(desired, reported);
  }

  /** 설비가 있고(없으면 404) 가상 미터 목록에 있어야 한다(없으면 409, 빈 설정 포함). */
  private void meter(String deviceId) {
    devices.get(deviceId);
    if (!properties.meter(deviceId)) throw ApiException.conflict("Device is not a virtual meter");
  }

  /** twin reported, 없으면 최신 telemetry의 전압 · 경보. 둘 다 없으면 null. */
  private Twin.Reported measured(String deviceId, ShadowClient.State current) {
    var reported = reported(current.reported());
    if (reported != null) return reported;
    var telemetry = devices.latestTelemetryOrNull(deviceId);
    return telemetry == null ? null : reported(json.valueToTree(telemetry));
  }

  /** desired의 alarmBits, 없으면(alarmBits가 생기기 전 desired) alarms에서 만든 값, 둘 다 없으면 0. */
  private static int previousBits(JsonNode previous) {
    if (previous == null) return 0;
    if (previous.path("alarmBits").isNumber()) return previous.get("alarmBits").intValue();
    return bitsOf(previous.get("alarms"));
  }

  /** desired의 comm, 없으면(comm이 생기기 전 desired) normal. */
  private static Twin.Comm previousComm(JsonNode previous) {
    var comm =
        previous != null && previous.path("comm").isString()
            ? Twin.Comm.orNull(previous.get("comm").stringValue())
            : null;
    return comm == null ? Twin.Comm.NORMAL : comm;
  }

  static int bitsOf(JsonNode alarms) {
    if (alarms == null || !alarms.isObject()) return 0;
    return new Twin.Alarms(
            alarms.path("pf").asBoolean(false) && alarms.path("pf").isBoolean(),
            alarms.path("freq").asBoolean(false) && alarms.path("freq").isBoolean(),
            alarms.path("thd").asBoolean(false) && alarms.path("thd").isBoolean())
        .bits();
  }

  /**
   * {volt, alarms, …} 모양이면 TwinState.reported 칸(volt · alarms · alarmBits · baseVolt · appliedAt ·
   * comm), 아니면 null. 경보는 alarmBits가 있으면 그 비트로, 없으면 alarms로.
   */
  static Twin.Reported reported(JsonNode source) {
    if (source == null || !source.path("volt").isNumber()) return null;
    var bitsNode = source.path("alarmBits");
    Integer bits = bitsNode.isNumber() ? bitsNode.intValue() : null;
    var base = source.path("baseVolt");
    var at = source.path("appliedAt");
    var comm = source.path("comm");
    return new Twin.Reported(
        source.get("volt").numberValue(),
        Twin.Alarms.of(bits != null ? bits : bitsOf(source.get("alarms"))),
        bits,
        base.isNumber() ? base.numberValue() : null,
        at.isString() ? at.stringValue() : null,
        comm.isString() ? comm.stringValue() : null);
  }
}
