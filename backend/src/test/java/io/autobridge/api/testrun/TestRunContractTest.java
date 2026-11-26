package io.autobridge.api.testrun;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.networknt.schema.JsonSchemaFactory;
import com.networknt.schema.SpecVersion;
import io.autobridge.api.Contracts;
import io.autobridge.api.support.TestProps;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryResponse;

/** D1 · D2 응답을 DynamoDB 항목 → TestsRepository → TestRunService로 만들어 공개 계약 스키마로 검사합니다. */
@Tag("contract")
class TestRunContractTest {
  private final ObjectMapper json = new ObjectMapper();

  /** AI 측정(poe measure)이 내는 TestSummary 모양 (measured=true). */
  private static final String MEASURED =
      """
      {"scope": "all", "measured": true,
       "accuracy": {"value": 0.9714, "rows": 35, "cells": 245},
       "confidentErrors": ["30021"],
       "detection": {"caught": 5, "total": 5,
         "matrix": [{"fault": "scale_x10", "scenario": "normal", "caught": true}]},
       "tests": {"passed": 24, "total": 24},
       "onoff": [{"name": "가상 미터 시험 켬 · 고장 탐지", "value": 5}],
       "scenarios": [{"name": "normal", "passed": 4, "total": 4}],
       "models": [{"model": "haiku", "accuracy": null, "elapsedS": 1.2, "costUsd": 0.001}],
       "heatmap": {"rows": ["30001"], "cols": ["번호", "명령", "칸", "형식", "배율", "단위", "이름"],
         "wrong": [[0, 4]]},
       "series": null,
       "rulesOffConfidentWrong": 3}
      """;

  private JsonNode spec() throws Exception {
    var spec =
        json.readTree(
            Files.readString(Path.of(System.getProperty("contractsDir"), "openapi.public.json")));
    nullableToTypeArray(spec);
    return spec;
  }

  /** OpenAPI 3.0 `nullable: true` → JSON Schema `type: [T, "null"]`. */
  private static void nullableToTypeArray(JsonNode node) {
    if (node instanceof ObjectNode object
        && object.path("nullable").asBoolean(false)
        && object.path("type").isTextual()) {
      String type = object.path("type").asText();
      object.putArray("type").add(type).add("null");
    }
    node.forEach(TestRunContractTest::nullableToTypeArray);
  }

  private void matches(String name, Object value) throws Exception {
    var schema = json.createObjectNode();
    schema.put("$ref", "#/components/schemas/" + name);
    schema.set("components", spec().path("components"));
    var errors =
        JsonSchemaFactory.getInstance(SpecVersion.VersionFlag.V202012)
            .getSchema(schema)
            .validate(Contracts.tree(value));
    assertTrue(errors.isEmpty(), errors::toString);
  }

  private static AttributeValue attribute(JsonNode node) {
    if (node.isNull()) return AttributeValue.fromNul(true);
    if (node.isBoolean()) return AttributeValue.fromBool(node.asBoolean());
    if (node.isNumber()) return AttributeValue.fromN(node.asText());
    if (node.isTextual()) return AttributeValue.fromS(node.asText());
    if (node.isArray()) {
      var list = new ArrayList<AttributeValue>();
      node.forEach(item -> list.add(attribute(item)));
      return AttributeValue.fromL(list);
    }
    var map = new LinkedHashMap<String, AttributeValue>();
    node.properties().forEach(e -> map.put(e.getKey(), attribute(e.getValue())));
    return AttributeValue.fromM(map);
  }

  private static TestRunService service(List<Map<String, AttributeValue>> items) {
    var db = Mockito.mock(DynamoDbClient.class);
    Mockito.when(db.query(Mockito.any(QueryRequest.class)))
        .thenReturn(QueryResponse.builder().items(items).build());
    return new TestRunService(new TestsRepository(db, TestProps.props()), TestProps.props());
  }

  /** AI finish 단계가 쓰는 시험 보고서 항목 (metric = report#{jobId}, report = TestSummary.reports 한 줄). */
  private static Map<String, AttributeValue> reportItem(String scope, JsonNode report) {
    return Map.of(
        "scope", AttributeValue.fromS(scope),
        "metric", AttributeValue.fromS("report#" + report.path("jobId").asText()),
        "report", attribute(report));
  }

  @Test
  void unmeasuredSummaryWithReportMatchesContractExample() throws Exception {
    var example =
        spec()
            .path("paths")
            .path("/v1/tests/summary")
            .path("get")
            .path("responses")
            .path("200")
            .path("content")
            .path("application/json")
            .path("example");
    var report = example.path("reports").get(0);
    var summary = service(List.of(reportItem("all", report))).summary("all");
    matches("TestSummary", summary);
    assertEquals(Contracts.tree(summary), example);
    var empty = service(List.of()).summary("job_01JD3T0A2B3C4D5E6F7G8H9J0K");
    matches("TestSummary", empty);
    assertEquals(List.of(), empty.reports());
  }

  /** 보고서는 최근 순, 모양이 틀린 항목은 건너뜀, report#가 아닌 모르는 metric은 무시. */
  @Test
  void reportsAreNewestFirstAndBrokenRowsAreSkipped() throws Exception {
    var older =
        json.readTree(
            "{\"jobId\":\"job_a\",\"deviceName\":null,\"result\":\"fail\",\"checkedAt\":\"2026-11-21T05:00:00.000Z\",\"evidenceUrl\":null}");
    var newer =
        json.readTree(
            "{\"jobId\":\"job_b\",\"deviceName\":\"PM-02\",\"result\":\"pass\",\"checkedAt\":\"2026-11-21T06:00:00.000Z\"}");
    var broken = json.readTree("{\"jobId\":\"job_c\",\"result\":\"maybe\"}");
    var summary =
        service(
                List.of(
                    reportItem("all", older), reportItem("all", newer), reportItem("all", broken)))
            .summary("all");
    matches("TestSummary", summary);
    var reports = summary.reports();
    assertEquals(
        List.of("job_b", "job_a"), reports.stream().map(TestRunService.Report::jobId).toList());
    assertEquals(null, reports.getFirst().evidenceUrl());
    assertEquals(false, summary.measured());
  }

  @Test
  void measuredSummaryAssembledFromStoredMetricsMatchesContract() throws Exception {
    var items = new ArrayList<Map<String, AttributeValue>>();
    json.readTree(MEASURED)
        .properties()
        .forEach(e -> {
          if (e.getKey().equals("scope")) return;
          items.add(
              Map.of(
                  "scope",
                  AttributeValue.fromS("all"),
                  "metric",
                  AttributeValue.fromS(e.getKey()),
                  e.getKey(),
                  attribute(e.getValue())));
        });

    var summary = service(items).summary("all");

    matches("TestSummary", summary);
    var expected = (ObjectNode) json.readTree(MEASURED);
    expected.remove("rulesOffConfidentWrong");
    expected.putArray("reports");
    assertEquals(expected, Contracts.tree(summary));
  }

  @Test
  void regressionMatchesContract() throws Exception {
    var now = Instant.now();
    var ts = TestRunService.TS.format(now);
    var items =
        List.of(
            Map.of(
                "site", AttributeValue.fromS("main"),
                "ts", AttributeValue.fromS(ts),
                "passRate", AttributeValue.fromN("1.0"),
                "failed", AttributeValue.fromL(List.of()),
                "ttl", AttributeValue.fromN("1766000000")),
            Map.of(
                "site", AttributeValue.fromS("main"),
                "ts", AttributeValue.fromS(ts),
                "score", AttributeValue.fromN("0.9")));
    var regression = service(items).regression("24h");
    matches("Regression", regression);
    assertEquals(1, regression.runs().size());
    assertEquals(1, regression.evalScores().size());
    matches("Regression", service(List.of()).regression("7d"));
  }
}
