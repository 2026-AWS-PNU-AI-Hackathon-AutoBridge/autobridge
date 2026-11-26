package io.autobridge.api.device;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.autobridge.api.aws.ShadowClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.ConditionalCheckFailedException;
import software.amazon.awssdk.services.dynamodb.model.DeleteItemRequest;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.iot.IotClient;
import software.amazon.awssdk.services.iot.model.CreateThingRequest;
import software.amazon.awssdk.services.iot.model.ResourceAlreadyExistsException;
import software.amazon.awssdk.services.iotdataplane.IotDataPlaneClient;

class DeviceProvisionerTest {
  final DynamoDbClient db = Mockito.mock(DynamoDbClient.class);
  final IotClient iot = Mockito.mock(IotClient.class);
  final DeviceRepository devices = new DeviceRepository(db, TestJson.ITEMS, TestProps.props());
  final Device device =
      Device.registered("dev_1", "PM", "main", "1F", "LS", "M", "modbus_tcp", "prof_a", 1, false);
  final DeviceProvisioner.ConfigDesired config =
      new DeviceProvisioner.ConfigDesired(
          "prof_a",
          1,
          "profiles/prof_a/v1/profile.json",
          new ConnectionSettings(Transport.MODBUS_TCP, "10.0.0.5", 502, 1, null, null, null, 1000));

  @Test
  void localModeWritesDeviceAndConfigShadowWithoutThing() {
    var shadows =
        new ShadowClient(Mockito.mock(IotDataPlaneClient.class), TestJson.JSON, TestProps.props());
    new DeviceProvisioner(devices, iot, shadows, TestProps.props()).provision(device, config);

    var put = ArgumentCaptor.forClass(PutItemRequest.class);
    Mockito.verify(db).putItem(put.capture());
    assertEquals("autobridge_devices", put.getValue().tableName());
    assertEquals("attribute_not_exists(deviceId)", put.getValue().conditionExpression());
    assertEquals(false, put.getValue().item().containsKey("location"));
    assertEquals(TestJson.tree(config), shadows.get("dev_1", "config").desired());
    assertEquals(
        "modbus_tcp",
        shadows.get("dev_1", "config").desired().at("/connection/transport").asString());
    Mockito.verifyNoInteractions(iot);
  }

  @Test
  void awsModeTreatsExistingThingAsSuccessRollsBackOnFailureAndRejectsDuplicates() {
    var shadows = Mockito.mock(ShadowClient.class);
    var provisioner = new DeviceProvisioner(devices, iot, shadows, TestProps.iotCore());
    Mockito.when(iot.createThing(Mockito.any(CreateThingRequest.class)))
        .thenThrow(ResourceAlreadyExistsException.builder().message("exists").build());
    provisioner.provision(device, config);
    Mockito.verify(iot)
        .createThing(CreateThingRequest.builder().thingName("autobridge-dev_1").build());
    Mockito.verify(shadows).updateDesired("dev_1", "config", config);

    Mockito.when(shadows.updateDesired(Mockito.any(), Mockito.any(), Mockito.any()))
        .thenThrow(new ApiException(ErrorCode.INTERNAL, "x"));
    assertThrows(ApiException.class, () -> provisioner.provision(device, config));
    Mockito.verify(db).deleteItem(Mockito.any(DeleteItemRequest.class));

    Mockito.when(db.putItem(Mockito.any(PutItemRequest.class)))
        .thenThrow(ConditionalCheckFailedException.builder().message("exists").build());
    assertEquals(
        "CONFLICT",
        assertThrows(ApiException.class, () -> provisioner.provision(device, config)).code());
  }
}
