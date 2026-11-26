package io.autobridge.api.notification;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import io.autobridge.api.Contracts;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import java.util.List;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryResponse;

/** E5 — 저장 칸(site · sk · ttl)은 내보내지 않고 계약 칸만. */
class NotificationRepositoryTest {
  @Test
  @Tag("contract")
  void recentNotificationsMatchContractWithoutStorageFields() throws Exception {
    var db = Mockito.mock(DynamoDbClient.class);
    Mockito.when(db.query(Mockito.any(QueryRequest.class)))
        .thenReturn(
            QueryResponse.builder()
                .items(
                    List.of(
                        TestJson.item(
                            "{'site': 'main', 'sk': '2026-11-21T05:20:00Z#ntf_1', 'ttl': 1,"
                                + " 'notificationId': 'ntf_1', 'ts': '2026-11-21T05:20:00Z', 'type': 'alarm',"
                                + " 'deviceId': 'dev_1', 'jobId': null, 'title': 'BMS / 3F / PM-01 · 역률 경보',"
                                + " 'body': '역률 0.89 (기준 0.90)', 'linkScreen': 'control'}")))
                .build());
    var controller =
        new NotificationController(
            new NotificationRepository(db, TestJson.ITEMS, TestProps.props()), TestProps.props());

    var page = controller.notifications();

    Contracts.assertResponse("E5", "get", "/v1/notifications", 200, page);
    assertEquals(
        List.of(Notification.Type.ALARM), page.items().stream().map(Notification::type).toList());
    var json = TestJson.tree(page).path("items").get(0);
    assertFalse(json.has("ttl"));
    assertFalse(json.has("site"));
    assertEquals("alarm", json.path("type").asString());
  }
}
