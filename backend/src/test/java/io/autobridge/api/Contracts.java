package io.autobridge.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.networknt.schema.JsonSchemaFactory;
import com.networknt.schema.SchemaValidatorsConfig;
import com.networknt.schema.SpecVersion;
import io.autobridge.api.support.TestJson;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/**
 * 시험이 읽는 계약 원본(docs/contracts/, Gradle 속성 contractsDir) — 사본을 두지 않는다. 스키마 검사기(networknt)가 Jackson 2
 * 트리를 받으므로, 검사할 값은 운영과 같은 Jackson 3 매퍼로 JSON 글로 바꾼 뒤 읽는다(HTTP 응답과 같은 모양).
 */
public final class Contracts {
  private static final ObjectMapper JSON = new ObjectMapper();

  private Contracts() {}

  public static JsonNode read(String file) throws Exception {
    return JSON.readTree(Files.readString(Path.of(System.getProperty("contractsDir"), file)));
  }

  public static JsonNode publicSpec() throws Exception {
    return read("openapi.public.json");
  }

  /** examples.json public.{operationId}.{request|response}. */
  public static JsonNode example(String operationId, String part) throws Exception {
    return read("examples.json").path("public").path(operationId).path(part);
  }

  /** 공개 계약의 components.schemas.{name}으로 검사 (OpenAPI 3.0 nullable 포함). */
  public static void assertSchema(String name, Object value) throws Exception {
    var schema = JSON.createObjectNode();
    schema.put("$ref", "#/components/schemas/" + name);
    validate(schema, publicSpec(), value, name);
  }

  /**
   * 공개 계약 operation의 응답 스키마로 검사. 4xx · 5xx는 application/problem+json, 그 밖은 application/json.
   *
   * @param id operationId (예: E3) — path · method가 그 operation인지도 확인한다
   */
  public static void assertResponse(String id, String method, String path, int status, Object body)
      throws Exception {
    assertResponse("openapi.public.json", id, method, path, status, body);
  }

  /** 계약 파일(openapi.public.json · openapi.internal.json)의 operation 응답 스키마로 검사. */
  public static void assertResponse(
      String file, String id, String method, String path, int status, Object body)
      throws Exception {
    var spec = read(file);
    var op = operation(spec, id, method, path);
    var content = op.at("/responses/" + status + "/content");
    var schema = content.path(status >= 400 ? "application/problem+json" : "application/json");
    assertTrue(schema.path("schema").isObject(), id + " has no " + status + " schema");
    validate(schema.path("schema"), spec, body, id + " " + status);
  }

  /** 계약 파일의 operation 요청 본문 스키마로 검사 (backend가 ai-api에 보내는 본문 등). */
  public static void assertRequest(String file, String id, String method, String path, Object body)
      throws Exception {
    var spec = read(file);
    var op = operation(spec, id, method, path);
    var schema = op.at("/requestBody/content/application~1json/schema");
    assertTrue(schema.isObject(), id + " has no request schema");
    validate(schema, spec, body, id + " request");
  }

  private static JsonNode operation(JsonNode spec, String id, String method, String path) {
    var op = spec.path("paths").path(path).path(method);
    assertEquals(id, op.path("operationId").asText());
    return op;
  }

  /** 메시지 계약(messages.schema.json) $defs.{name}으로 검사. */
  public static void assertMessage(String name, Object value) throws Exception {
    var messages = read("messages.schema.json");
    validate(messages.at("/$defs/" + name), messages, value, name);
  }

  private static void validate(JsonNode schema, JsonNode root, Object value, String label) {
    var copy = (ObjectNode) schema.deepCopy();
    for (String key : List.of("components", "$defs"))
      if (root.has(key)) copy.set(key, root.get(key));
    var errors =
        JsonSchemaFactory.getInstance(SpecVersion.VersionFlag.V202012)
            .getSchema(copy, SchemaValidatorsConfig.builder().nullableKeywordEnabled(true).build())
            .validate(tree(value));
    assertTrue(errors.isEmpty(), label + ": " + errors);
  }

  /** 값 → Jackson 2 트리 (Jackson 3로 JSON 글을 만든 뒤 읽음). */
  public static JsonNode tree(Object value) {
    try {
      return JSON.readTree(TestJson.write(value));
    } catch (com.fasterxml.jackson.core.JsonProcessingException broken) {
      throw new IllegalStateException(broken);
    }
  }
}
