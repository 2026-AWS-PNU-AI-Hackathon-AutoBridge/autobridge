package io.autobridge.api.device;

import io.autobridge.api.aws.ShadowClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.config.AutobridgeProperties;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.services.iot.IotClient;
import software.amazon.awssdk.services.iot.model.CreateThingRequest;
import software.amazon.awssdk.services.iot.model.ResourceAlreadyExistsException;

/** 설비 연결 (B3 · F4 공용): Thing(IoT Core 모드만) → config Shadow desired. F4는 설비 항목도 먼저 만든다. */
@Component
public class DeviceProvisioner {
  public static final String CONFIG_SHADOW = "config";
  private final DeviceRepository devices;
  private final IotClient iot;
  private final ShadowClient shadows;
  private final boolean iotCore;

  public DeviceProvisioner(
      DeviceRepository devices,
      IotClient iot,
      ShadowClient shadows,
      AutobridgeProperties properties) {
    this.devices = devices;
    this.iot = iot;
    this.shadows = shadows;
    this.iotCore = properties.iotCore();
  }

  /** config Shadow desired (ShadowConfigDesired). */
  public record ConfigDesired(
      String profileId, int profileVersion, String s3Key, ConnectionSettings connection) {}

  /** F4 — 새 설비 항목 → Thing → config. Thing · Shadow가 실패하면 설비 항목을 지운다. */
  public void provision(Device device, ConfigDesired config) {
    devices.create(device);
    try {
      connect(device.deviceId(), config);
    } catch (RuntimeException error) {
      devices.delete(device.deviceId());
      if (error instanceof ApiException) throw error;
      throw new ApiException(ErrorCode.INTERNAL, "IoT Thing 생성에 실패했습니다.", error);
    }
  }

  /** Thing(이미 있으면 성공 — 같은 승인을 다시 해도 같은 결과) → config Shadow desired. */
  public void connect(String deviceId, ConfigDesired config) {
    if (iotCore) createThing(deviceId);
    shadows.updateDesired(deviceId, CONFIG_SHADOW, config);
  }

  private void createThing(String deviceId) {
    try {
      iot.createThing(
          CreateThingRequest.builder().thingName(ShadowClient.thingName(deviceId)).build());
    } catch (ResourceAlreadyExistsException exists) {
      // 같은 이름의 Thing이 이미 있으면 성공
    }
  }
}
