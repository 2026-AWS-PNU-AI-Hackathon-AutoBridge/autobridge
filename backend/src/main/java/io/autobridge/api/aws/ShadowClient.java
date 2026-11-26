package io.autobridge.api.aws;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.config.AutobridgeProperties;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.core.SdkBytes;
import software.amazon.awssdk.services.iotdataplane.IotDataPlaneClient;
import software.amazon.awssdk.services.iotdataplane.model.GetThingShadowRequest;
import software.amazon.awssdk.services.iotdataplane.model.ResourceNotFoundException;
import software.amazon.awssdk.services.iotdataplane.model.UpdateThingShadowRequest;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * named Shadow(config · command · twin) 읽기 · desired 쓰기. Thing 이름은 {@code autobridge-{deviceId}}.
 *
 * <p>모드: IoT 끝점이 있으면 IoT Core, 없고 게이트웨이 주소가 있으면 게이트웨이 {@code /local/shadow}, 둘 다 없으면 메모리.
 */
@Component
public class ShadowClient {
  public static final Set<String> NAMES = Set.of("config", "command", "twin");
  private final IotDataPlaneClient iot;
  private final JsonMapper json;
  private final boolean aws;
  private final String edge;
  private final String token;
  // HTTP/1.1 고정: 기본값(HTTP/2)은 http:// 주소에 h2c 업그레이드를 보내고, 게이트웨이(uvicorn)는 본문 있는 요청을 끊는다
  private final HttpClient http =
      HttpClient.newBuilder()
          .version(HttpClient.Version.HTTP_1_1)
          .connectTimeout(Duration.ofSeconds(2))
          .build();
  private final Map<String, ObjectNode> memory = new ConcurrentHashMap<>();

  public ShadowClient(IotDataPlaneClient iot, JsonMapper json, AutobridgeProperties properties) {
    this.iot = iot;
    this.json = json;
    this.aws = properties.iotCore();
    this.edge = properties.edgeUrl().replaceAll("/+$", "");
    this.token = properties.internalToken();
  }

  /** Shadow의 state. desired · reported가 없으면 그 칸은 null. */
  public record State(JsonNode desired, JsonNode reported) {
    static State of(JsonNode state) {
      if (state == null || !state.isObject()) return new State(null, null);
      return new State(object(state.get("desired")), object(state.get("reported")));
    }

    private static JsonNode object(JsonNode node) {
      return node != null && node.isObject() ? node : null;
    }

    public boolean empty() {
      return desired == null && reported == null;
    }
  }

  public static String thingName(String deviceId) {
    return "autobridge-" + deviceId;
  }

  public State get(String deviceId, String name) {
    String thing = thing(deviceId, name);
    return guard(() -> {
      if (aws) {
        var request = GetThingShadowRequest.builder().thingName(thing).shadowName(name).build();
        try {
          return state(iot.getThingShadow(request).payload().asUtf8String());
        } catch (ResourceNotFoundException missing) {
          return new State(null, null);
        }
      }
      if (!edge.isBlank()) return state(call("GET", thing, name, null));
      var stored = memory.get(thing + "#" + name);
      return State.of(stored == null ? null : stored.deepCopy());
    });
  }

  /** desired 칸을 합쳐 쓰고(null 칸은 지움) 바뀐 state를 돌려준다. desired는 record · 트리 모두 된다. */
  public State updateDesired(String deviceId, String name, Object desired) {
    String thing = thing(deviceId, name);
    JsonNode tree = json.valueToTree(desired);
    if (!(tree instanceof ObjectNode changes))
      throw new IllegalArgumentException("desired must be an object");
    var body = JsonNodeFactory.instance.objectNode();
    body.putObject("state").set("desired", changes);
    return guard(() -> {
      if (aws) {
        iot.updateThingShadow(
            UpdateThingShadowRequest.builder()
                .thingName(thing)
                .shadowName(name)
                .payload(SdkBytes.fromUtf8String(json.writeValueAsString(body)))
                .build());
        return get(deviceId, name);
      }
      if (!edge.isBlank()) return state(call("POST", thing, name, body));
      var merged = memory.compute(thing + "#" + name, (key, old) -> merge(old, changes));
      return State.of(merged.deepCopy());
    });
  }

  private String call(String method, String thing, String name, JsonNode body) throws Exception {
    String query =
        "?thingName=" + URLEncoder.encode(thing, StandardCharsets.UTF_8) + "&name=" + name;
    var request =
        HttpRequest.newBuilder(URI.create(edge + "/local/shadow" + query))
            .timeout(Duration.ofSeconds(3))
            .header("Content-Type", "application/json")
            .header("X-Internal-Token", token)
            .method(
                method,
                body == null
                    ? HttpRequest.BodyPublishers.noBody()
                    : HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)))
            .build();
    var response = http.send(request, HttpResponse.BodyHandlers.ofString());
    if (response.statusCode() / 100 != 2)
      throw new IllegalStateException("gateway shadow " + response.statusCode());
    return response.body();
  }

  private State state(String payload) {
    return State.of(json.readTree(payload).get("state"));
  }

  private static ObjectNode merge(ObjectNode old, ObjectNode desired) {
    var next = old == null ? JsonNodeFactory.instance.objectNode() : old.deepCopy();
    var merged =
        next.get("desired") instanceof ObjectNode existing
            ? existing
            : JsonNodeFactory.instance.objectNode();
    desired
        .properties()
        .forEach(entry -> {
          if (entry.getValue().isNull()) merged.remove(entry.getKey());
          else merged.set(entry.getKey(), entry.getValue());
        });
    next.set("desired", merged);
    return next;
  }

  private static String thing(String deviceId, String name) {
    if (!NAMES.contains(name)) throw new IllegalArgumentException("Unknown shadow " + name);
    return thingName(deviceId);
  }

  private static <T> T guard(Callable<T> call) {
    try {
      return call.call();
    } catch (ApiException | IllegalArgumentException error) {
      throw error;
    } catch (Exception error) {
      if (error instanceof InterruptedException) Thread.currentThread().interrupt();
      throw new ApiException(ErrorCode.INTERNAL, "Shadow 호출에 실패했습니다.", error);
    }
  }
}
