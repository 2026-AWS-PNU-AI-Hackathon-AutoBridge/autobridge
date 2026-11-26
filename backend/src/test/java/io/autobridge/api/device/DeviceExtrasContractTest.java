package io.autobridge.api.device;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.Contracts;
import io.autobridge.api.aws.ShadowClient;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.support.TestValidation;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import software.amazon.awssdk.services.iotdataplane.IotDataPlaneClient;
import tools.jackson.databind.JsonNode;

/**
 * C6 · C7 · E7과 칸(C1 location · alarmAck, C4 alarmBits · rampMs)을 계약 예시 요청으로 실제 서비스 응답을 만들어 공개 계약
 * 스키마로 검사하고, 새 칸이 빠지지 않았는지 본다. 예시 요청이 요청 record로 그대로 읽히는지도 본다.
 */
@Tag("contract")
class DeviceExtrasContractTest {
  private final DeviceRepository devices = Mockito.mock(DeviceRepository.class);
  private final DeviceService service = new DeviceService(devices, TestProps.props());

  private static <T> T exampleRequest(String id, Class<T> type) throws Exception {
    var request = TestJson.parse(Contracts.example(id, "request").toString(), type);
    assertEquals(Set.of(), TestValidation.invalid(request), id + " 예시 요청");
    return request;
  }

  private static void has(JsonNode view, String... keys) {
    for (String key : keys) assertTrue(view.has(key), "missing " + key + " in " + view);
  }

  @Test
  void c1ShowsLocationAndAlarmAckAndC6E7SaveThem() throws Exception {
    var device = DeviceServiceTest.device("dev_123");
    Mockito.when(devices.bySite("main")).thenReturn(List.of(device));
    var empty = TestJson.tree(service.list("main")).path("items").get(0);
    has(empty, "location", "alarmAck");
    assertTrue(empty.path("location").isNull());
    Contracts.assertResponse("C1", "get", "/v1/devices", 200, service.list("main"));

    var c6 = exampleRequest("C6", DeviceRequests.LocationUpdate.class);
    var saved = service.saveLocation("dev_123", c6);
    Contracts.assertResponse("C6", "put", "/v1/devices/{deviceId}/location", 200, saved);
    var stored = ArgumentCaptor.forClass(Device.Location.class);
    Mockito.verify(devices).setLocation(Mockito.eq("dev_123"), stored.capture());

    var e7 = exampleRequest("E7", DeviceRequests.AlarmAckRequest.class);
    var ack = service.acknowledgeAlarm("dev_123", e7, "usr_1");
    Contracts.assertResponse("E7", "post", "/v1/devices/{deviceId}/alarm-ack", 200, ack);
    var storedAck = ArgumentCaptor.forClass(Device.AlarmAck.class);
    Mockito.verify(devices).setAlarmAck(Mockito.eq("dev_123"), storedAck.capture());

    // 저장소가 다시 읽는 모양 그대로 (DynamoDB 항목 → record)
    var reread =
        TestJson.ITEMS.read(
            TestJson.ITEMS.item(
                new Device(
                    device.deviceId(),
                    device.name(),
                    device.site(),
                    device.floor(),
                    device.vendor(),
                    device.model(),
                    device.transport(),
                    device.profileId(),
                    device.profileVersion(),
                    device.fromCache(),
                    TestJson.tree(stored.getValue()),
                    TestJson.tree(storedAck.getValue()))),
            Device.class);
    Mockito.when(devices.bySite("main")).thenReturn(List.of(reread));
    var list = service.list("main");
    Contracts.assertResponse("C1", "get", "/v1/devices", 200, list);
    var item = list.items().getFirst();
    assertEquals(new Device.Location("3F", 0.42, 0.61), item.location());
    assertEquals("usr_1", item.alarmAck().by());
    assertEquals("현장 확인 중", item.alarmAck().note());
  }

  @Test
  void c4AndC7TwinStateCarriesNewFields() throws Exception {
    var shadows =
        new ShadowClient(Mockito.mock(IotDataPlaneClient.class), TestJson.JSON, TestProps.props()) {
          @Override
          public State get(String deviceId, String name) {
            var state = super.get(deviceId, name);
            return new State(
                state.desired(),
                TestJson.tree(
                    "{'volt': 224.6, 'alarms': {'pf': true, 'freq': false, 'thd': false},"
                        + " 'alarmBits': 8, 'baseVolt': 220.9, 'appliedAt': '2026-11-21T05:10:03Z'}"));
          }
        };
    var twin = new TwinService(devices, shadows, TestJson.JSON, TestProps.meters("dev_123"));

    var state = twin.update("dev_123", exampleRequest("C4", Twin.Update.class));
    Contracts.assertResponse("C4", "put", "/v1/twin/{deviceId}", 200, state);
    var json = TestJson.tree(state);
    has(json.path("desired"), "volt", "alarms", "alarmBits", "rampMs", "comm");
    has(json.path("reported"), "volt", "alarms", "alarmBits", "baseVolt", "appliedAt");
    assertEquals(5000, state.desired().rampMs());

    var c7 = twin.state("dev_123");
    Contracts.assertResponse("C7", "get", "/v1/twin/{deviceId}", 200, c7);
    assertEquals(8, c7.desired().alarmBits());
    // 계약 ShadowTwinDesired와 같은 모양으로 Shadow에 씀
    Contracts.assertMessage("ShadowTwinDesired", shadows.get("dev_123", "twin").desired());
  }
}
