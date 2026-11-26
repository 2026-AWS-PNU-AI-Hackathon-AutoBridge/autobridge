package io.autobridge.api.aws;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.sun.net.httpserver.HttpServer;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import software.amazon.awssdk.services.iotdataplane.IotDataPlaneClient;

class ShadowClientTest {
  @Test
  void localModeMergesDesiredAndDropsNullFields() {
    var iot = Mockito.mock(IotDataPlaneClient.class);
    var shadows = new ShadowClient(iot, TestJson.JSON, TestProps.props());
    assertEquals("autobridge-dev_1", ShadowClient.thingName("dev_1"));
    assertTrue(shadows.get("dev_1", "twin").empty());

    shadows.updateDesired("dev_1", "twin", Map.of("volt", 230, "alarms", Map.of("pf", true)));
    var clear = new HashMap<String, Object>();
    clear.put("alarms", null);
    var state = shadows.updateDesired("dev_1", "twin", clear);

    assertEquals(TestJson.tree("{'volt': 230}"), state.desired());
    assertNull(state.reported());
    assertTrue(shadows.get("dev_1", "config").empty());
    assertThrows(IllegalArgumentException.class, () -> shadows.get("dev_1", "other"));
    Mockito.verifyNoInteractions(iot);
  }

  @Test
  void gatewayModeSendsPlainHttp11WithoutH2cUpgrade() throws Exception {
    var seen = new CopyOnWriteArrayList<String>();
    var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/local/shadow",
        exchange -> {
          var upgrade = exchange.getRequestHeaders().getFirst("Upgrade");
          seen.add(
              exchange.getRequestMethod()
                  + " "
                  + exchange.getProtocol()
                  + " "
                  + upgrade
                  + " "
                  + exchange.getRequestHeaders().getFirst("X-Internal-Token")
                  + " "
                  + exchange.getRequestURI().getQuery());
          var body = "{\"state\":{\"desired\":{\"volt\":230}}}".getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(200, body.length);
          exchange.getResponseBody().write(body);
          exchange.close();
        });
    server.start();
    try {
      var edge = "http://127.0.0.1:" + server.getAddress().getPort() + "/";
      var shadows =
          new ShadowClient(
              Mockito.mock(IotDataPlaneClient.class),
              TestJson.JSON,
              TestProps.gateway(edge, "tok"));
      var state = shadows.updateDesired("dev_1", "twin", Map.of("volt", 230));
      assertEquals(TestJson.tree("{'volt': 230}"), state.desired());
      assertEquals(
          List.of("POST HTTP/1.1 null tok thingName=autobridge-dev_1&name=twin"),
          List.copyOf(seen));
    } finally {
      server.stop(0);
    }
  }
}
