package io.autobridge.api.registry;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.sun.net.httpserver.HttpServer;
import io.autobridge.api.Contracts;
import io.autobridge.api.ai.AiApiClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.Problem;
import io.autobridge.api.device.DeviceProvisioner;
import io.autobridge.api.profile.ProfileStore;
import io.autobridge.api.registry.RegistryRepository.RegressionRun;
import io.autobridge.api.support.FakeS3;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import tools.jackson.databind.node.ObjectNode;

/**
 * F1~F4 응답을 openapi.public.json, ai-api에 보내는 I5 · I6 요청을 openapi.internal.json으로 검사한다. 요청은 계약 예시.
 */
@Tag("contract")
class RegistryResponseContractTest {
  private static final String INTERNAL = "openapi.internal.json";
  private final RegistryRepository repository = Mockito.mock(RegistryRepository.class);
  private final AiApiClient ai = Mockito.mock(AiApiClient.class);
  private final FakeS3 s3 = new FakeS3();
  private final RegistryService service = service(ai);

  private RegistryService service(AiApiClient client) {
    return new RegistryService(
        repository,
        client,
        Mockito.mock(DeviceProvisioner.class),
        new ProfileStore(s3.client, TestJson.JSON, TestProps.props()),
        TestProps.props());
  }

  private static <T> T example(String id, Class<T> type) throws Exception {
    return TestJson.parse(Contracts.example(id, "request").toString(), type);
  }

  /** modbus_rtu: host · port null. */
  static final String RTU =
      "{'transport': 'modbus_rtu', 'host': null, 'port': null, 'slaveId': 1, 'baud': 9600,"
          + " 'parity': 'none', 'deviceInstance': null, 'pollMs': 1000}";

  private Object sent(Class<?> response) {
    var sent = ArgumentCaptor.forClass(Object.class);
    if (response == null) Mockito.verify(ai).post(Mockito.any(), sent.capture(), Mockito.any());
    else
      Mockito.verify(ai).post(Mockito.any(), sent.capture(), Mockito.any(), Mockito.eq(response));
    return sent.getValue();
  }

  @Test
  void registryListAndDetailMatchContract() throws Exception {
    var profile =
        new RegistryRepository.Entry(
            "prof_lselectric_gimac1000",
            1,
            "LS ELECTRIC",
            "GIMAC1000",
            "V4.4",
            "2026-11-21T05:02:00Z",
            "engineer-01",
            "approved",
            41,
            null,
            TestJson.tree("[{'key': 'poll_ms', 'value': '1000'}]"));
    Mockito.when(repository.all())
        .thenReturn(
            List.of(profile, RegistryServiceTest.profile("prof_new", 1, "2026-11-22T00:00:00Z")));
    Mockito.when(repository.deviceCounts()).thenReturn(Map.of("prof_lselectric_gimac1000", 1));
    Mockito.when(repository.latestRegression("main"))
        .thenReturn(new RegressionRun("2026-11-21T06:00:00Z", 1.0));
    Mockito.when(repository.versions("prof_lselectric_gimac1000")).thenReturn(List.of(profile));
    Mockito.when(repository.version("prof_lselectric_gimac1000", 1)).thenReturn(profile);
    // 등록부에 s3Key가 없으면 규칙 경로에서 읽는다
    s3.with(
        "profiles/prof_lselectric_gimac1000/v1/profile.json",
        Contracts.read("examples.json")
            .path("messages")
            .path("ProfileDoc")
            .toString()
            .getBytes(StandardCharsets.UTF_8));

    Contracts.assertResponse("F1", "get", "/v1/registry", 200, service.list());
    var plain = service.detail("prof_lselectric_gimac1000", null);
    Contracts.assertResponse("F2", "get", "/v1/registry/{profileId}", 200, plain);
    assertEquals(true, TestJson.tree(plain).has("points"));
    var picked = service.detail("prof_lselectric_gimac1000", 1);
    Contracts.assertResponse("F2", "get", "/v1/registry/{profileId}", 200, picked);
    assertEquals(
        Contracts.read("examples.json").at("/messages/ProfileDoc/points").size(),
        picked.points().size());
  }

  @Test
  void identifyCallsI5AndMatchesContract() throws Exception {
    var body = example("F3", RegistryService.IdentifyRequest.class);
    Mockito.when(ai.post(Mockito.eq("/v1/devices/identify"), Mockito.any(), Mockito.any()))
        .thenReturn(TestJson.raw(Contracts.example("F3", "response").toString()));
    Contracts.assertResponse("F3", "post", "/v1/devices/identify", 200, service.identify(body));
    Contracts.assertRequest(INTERNAL, "I5", "post", "/v1/devices/identify", sent(null));
  }

  /**
   * RTU 설비: 공개 F3 요청의 host · port null을 I5에 그대로 넘기고, I5의 vendor · model · version null을 그대로 돌려준다.
   */
  @Test
  void identifyPassesNullConnectionAndNullResultThrough() throws Exception {
    var body = TestJson.read("{'connection': " + RTU + "}", RegistryService.IdentifyRequest.class);
    var unknown =
        TestJson.tree(
            "{'vendor': null, 'model': null, 'version': null, 'method': 'modbus_43', 'candidates': []}");
    Mockito.when(ai.post(Mockito.any(), Mockito.any(), Mockito.any())).thenReturn(unknown);

    Contracts.assertResponse("F3", "post", "/v1/devices/identify", 200, service.identify(body));
    var sent = sent(null);
    Contracts.assertRequest(INTERNAL, "I5", "post", "/v1/devices/identify", sent);
    assertEquals(TestJson.tree("{'connection': " + RTU + "}"), TestJson.raw(TestJson.write(sent)));
    Contracts.assertResponse(INTERNAL, "I5", "post", "/v1/devices/identify", 200, unknown);
  }

  /** 실제 AiApiClient로 I5의 409 DEVICE_OFFLINE Problem을 받아 F3의 409 DEVICE_OFFLINE Problem으로 돌려준다. */
  @Test
  void identifyMapsI5DeviceOfflineToF3Problem() throws Exception {
    var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/v1/devices/identify",
        exchange -> {
          byte[] body = "{\"status\":409,\"code\":\"DEVICE_OFFLINE\"}".getBytes();
          exchange.getResponseHeaders().add("Content-Type", "application/problem+json");
          exchange.sendResponseHeaders(409, body.length);
          exchange.getResponseBody().write(body);
          exchange.close();
        });
    server.start();
    try {
      var client =
          new AiApiClient(
              "http://127.0.0.1:" + server.getAddress().getPort(), "token", TestJson.JSON);
      var body =
          TestJson.read("{'connection': " + RTU + "}", RegistryService.IdentifyRequest.class);
      var error = assertThrows(ApiException.class, () -> service(client).identify(body));
      var problem =
          Problem.of(error.errorCode(), error.getMessage(), "/api/v1/devices/identify", "req_1");
      assertEquals(409, problem.status());
      assertEquals("DEVICE_OFFLINE", problem.code());
      Contracts.assertResponse("F3", "post", "/v1/devices/identify", 409, problem);
    } finally {
      server.stop(0);
    }
  }

  @Test
  void connectCallsI6AndMatchesContract() throws Exception {
    var body = example("F4", RegistryService.DeviceCreate.class);
    Mockito.when(repository.version("prof_lselectric_gimac1000", 1))
        .thenReturn(RegistryServiceTest.profile("prof_lselectric_gimac1000", 1, "t"));
    Mockito.when(
            ai.post(
                Mockito.any(),
                Mockito.any(),
                Mockito.any(),
                Mockito.eq(RegistryService.QuickTestResult.class)))
        .thenReturn(RegistryServiceTest.quick(24, 24, "[]"));
    Contracts.assertResponse("F4", "post", "/v1/devices", 201, service.connect(body));
    // I6로 보낸 요청은 QuickTestRequest 스키마에 맞아야 한다
    Contracts.assertRequest(
        INTERNAL,
        "I6",
        "post",
        "/v1/devices/quick-test",
        sent(RegistryService.QuickTestResult.class));
  }

  /** RTU(host · port null) · BACnet(slaveId null, 빈 name · floor, pollMs 0)도 그대로 I6에 넘기고 201이다. */
  @Test
  void connectPassesNullConnectionFieldsToI6() throws Exception {
    var bacnet =
        "{'transport': 'bacnet_ip', 'host': '10.0.3.30', 'port': 47808, 'slaveId': null,"
            + " 'baud': null, 'parity': null, 'deviceInstance': 1001, 'pollMs': 0}";
    Mockito.when(repository.version("prof_lselectric_gimac1000", 1))
        .thenReturn(RegistryServiceTest.profile("prof_lselectric_gimac1000", 1, "t"));
    Mockito.when(
            ai.post(
                Mockito.any(),
                Mockito.any(),
                Mockito.any(),
                Mockito.eq(RegistryService.QuickTestResult.class)))
        .thenReturn(RegistryServiceTest.quick(24, 24, "[]"));
    for (var connection : List.of(RTU, bacnet)) {
      var json = (ObjectNode) TestJson.raw(Contracts.example("F4", "request").toString());
      json.set("connection", TestJson.tree(connection));
      if (connection.equals(bacnet)) json.put("name", "").put("floor", "");
      Contracts.assertRequest("openapi.public.json", "F4", "post", "/v1/devices", json);
      var body = TestJson.JSON.treeToValue(json, RegistryService.DeviceCreate.class);

      Contracts.assertResponse("F4", "post", "/v1/devices", 201, service.connect(body));
      var sent = TestJson.raw(TestJson.write(sent(RegistryService.QuickTestResult.class)));
      Contracts.assertRequest(INTERNAL, "I6", "post", "/v1/devices/quick-test", sent);
      assertEquals(TestJson.tree(connection), sent.path("connection"));
      Mockito.clearInvocations(ai);
    }
  }
}
