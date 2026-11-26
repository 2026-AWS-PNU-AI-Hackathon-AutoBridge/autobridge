package io.autobridge.api.control;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.control.ControlTypes.Status;
import io.autobridge.api.device.DeviceRepository;
import io.autobridge.api.notification.NotificationRepository;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;

class ControlNotifierTest {
  private final DynamoDbClient db = Mockito.mock(DynamoDbClient.class);
  private final FakeControlRepository requests = new FakeControlRepository();
  private final DeviceRepository devices = Mockito.mock(DeviceRepository.class);
  private final ControlNotifier notifier =
      new ControlNotifier(
          new NotificationRepository(db, TestJson.ITEMS, TestProps.props()),
          requests,
          devices,
          TestProps.props());

  private PutItemRequest written() {
    var captor = ArgumentCaptor.forClass(PutItemRequest.class);
    Mockito.verify(db).putItem(captor.capture());
    return captor.getValue();
  }

  @Test
  void approvedAndRejectedDecisionsWriteE5Notifications() {
    requests.requests.put(
        "cr_1", FakeControlRepository.proposal("cr_1", "dev_123", "2026-11-21T05:00:00.000000Z"));
    Mockito.when(devices.find("dev_123"))
        .thenReturn(Optional.of(ControlServiceTest.device("dev_123", "PM-1F-01", "1F")));

    notifier.decided("cr_1", Status.EXECUTING);

    var put = written();
    assertEquals("autobridge_notifications", put.tableName());
    var item = put.item();
    assertEquals("main", item.get("site").s());
    assertEquals("control_approved", item.get("type").s());
    assertEquals("dev_123", item.get("deviceId").s());
    assertTrue(item.get("jobId").nul());
    assertEquals("control", item.get("linkScreen").s());
    assertEquals("PM-1F-01 · 제어 승인: MAX DEMAND W RESET", item.get("title").s());
    String id = item.get("notificationId").s();
    assertTrue(id.startsWith("ntf_"));
    assertEquals(item.get("ts").s() + "#" + id, item.get("sk").s());
    assertTrue(Long.parseLong(item.get("ttl").n()) > System.currentTimeMillis() / 1000);

    Mockito.reset(db);
    notifier.decided("cr_1", Status.REJECTED);
    assertEquals("control_rejected", written().item().get("type").s());
  }

  @Test
  void writeFailureOrMissingRequestNeverFailsTheDecision() {
    notifier.decided("cr_missing", Status.REJECTED);
    Mockito.verifyNoInteractions(db);

    requests.requests.put(
        "cr_2", FakeControlRepository.proposal("cr_2", "dev_9", "2026-11-21T05:00:00.000000Z"));
    Mockito.when(devices.find("dev_9")).thenThrow(new IllegalStateException("gone"));
    Mockito.when(db.putItem(Mockito.any(PutItemRequest.class)))
        .thenThrow(new IllegalStateException("table down"));
    assertDoesNotThrow(() -> notifier.decided("cr_2", Status.EXECUTING));
    // 설비 이름을 모르면 설비 ID로
    assertTrue(written().item().get("title").s().startsWith("dev_9 · 제어 승인"));
  }
}
