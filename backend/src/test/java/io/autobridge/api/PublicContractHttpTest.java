package io.autobridge.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpCookie;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.OffsetDateTime;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;

@Tag("contract")
@ActiveProfiles("local")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class PublicContractHttpTest {
  private final ObjectMapper json = new ObjectMapper();

  @LocalServerPort int port;

  @Test
  void a1G1G2MatchPublicContractOverHttp() throws Exception {
    JsonNode spec =
        json.readTree(
            Files.readString(Path.of(System.getProperty("contractsDir"), "openapi.public.json")));
    var cookies = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
    var client = HttpClient.newBuilder().cookieHandler(cookies).build();
    String base = "http://localhost:" + port + "/api";

    var anonymous =
        client.send(
            HttpRequest.newBuilder(URI.create(base + "/v1/me")).GET().build(),
            HttpResponse.BodyHandlers.ofString());
    assertEquals(401, anonymous.statusCode());
    assertEquals("UNAUTHENTICATED", json.readTree(anonymous.body()).path("code").asText());

    String csrf =
        cookies.getCookieStore().getCookies().stream()
            .filter(cookie -> cookie.getName().equals("XSRF-TOKEN"))
            .map(HttpCookie::getValue)
            .findFirst()
            .orElseThrow();
    var login =
        client.send(
            HttpRequest.newBuilder(URI.create(base + "/v1/auth/dev-login"))
                .header("X-XSRF-TOKEN", csrf)
                .POST(HttpRequest.BodyPublishers.noBody())
                .build(),
            HttpResponse.BodyHandlers.ofString());
    assertEquals(200, login.statusCode());

    var me =
        client.send(
            HttpRequest.newBuilder(URI.create(base + "/v1/me")).GET().build(),
            HttpResponse.BodyHandlers.ofString());
    assertOperation(spec, "G1", "get", "/v1/me", me);

    var upload =
        client.send(
            HttpRequest.newBuilder(URI.create(base + "/v1/uploads"))
                .header("X-XSRF-TOKEN", csrf)
                .header("Content-Type", "application/json")
                .POST(
                    HttpRequest.BodyPublishers.ofString(
                        "{\"fileName\":\"manual.pdf\",\"contentType\":\"application/pdf\",\"size\":1024}"))
                .build(),
            HttpResponse.BodyHandlers.ofString());
    assertOperation(spec, "A1", "post", "/v1/uploads", upload);

    var logout =
        client.send(
            HttpRequest.newBuilder(URI.create(base + "/v1/auth/logout"))
                .header("X-XSRF-TOKEN", csrf)
                .POST(HttpRequest.BodyPublishers.noBody())
                .build(),
            HttpResponse.BodyHandlers.ofString());
    assertOperation(spec, "G2", "post", "/v1/auth/logout", logout);
  }

  private void assertOperation(
      JsonNode spec, String id, String method, String path, HttpResponse<String> response)
      throws Exception {
    JsonNode operation = spec.path("paths").path(path).path(method);
    assertEquals(id, operation.path("operationId").asText());
    JsonNode expected = operation.path("responses").path(Integer.toString(response.statusCode()));
    assertFalse(expected.isMissingNode(), id + " returned an undocumented status");
    if (expected.path("headers").has("X-Request-Id"))
      assertTrue(response.headers().firstValue("X-Request-Id").isPresent());
    JsonNode schema = expected.path("content").path("application/json").path("schema");
    if (schema.isMissingNode()) {
      assertTrue(response.body().isBlank());
    } else {
      assertTrue(
          response.headers().firstValue("Content-Type").orElse("").startsWith("application/json"));
      assertSchema(spec, schema, json.readTree(response.body()));
    }
  }

  private void assertSchema(JsonNode spec, JsonNode schema, JsonNode actual) {
    if (schema.has("$ref")) {
      String name = schema.path("$ref").asText().replace("#/components/schemas/", "");
      assertSchema(spec, spec.path("components").path("schemas").path(name), actual);
      return;
    }
    if (actual.isNull()) {
      assertTrue(schema.path("nullable").asBoolean(false), "Non-nullable value was null");
      return;
    }
    switch (schema.path("type").asText()) {
      case "object" -> {
        assertTrue(actual.isObject());
        for (JsonNode field : schema.path("required"))
          assertTrue(actual.has(field.asText()), "Missing " + field.asText());
        schema
            .path("properties")
            .properties()
            .forEach(entry -> {
              if (actual.has(entry.getKey()))
                assertSchema(spec, entry.getValue(), actual.path(entry.getKey()));
            });
      }
      case "string" -> {
        assertTrue(actual.isTextual());
        if (schema.path("format").asText().equals("date-time"))
          OffsetDateTime.parse(actual.asText());
      }
      case "integer", "number" -> assertTrue(actual.isNumber());
      case "boolean" -> assertTrue(actual.isBoolean());
      case "array" -> {
        assertTrue(actual.isArray());
        actual.forEach(item -> assertSchema(spec, schema.path("items"), item));
      }
      default -> throw new AssertionError("Unsupported schema type: " + schema);
    }
    if (schema.has("enum")) {
      boolean allowed = false;
      for (JsonNode value : schema.path("enum")) allowed |= value.equals(actual);
      assertTrue(allowed, "Value is outside the contract enum");
    }
  }
}
