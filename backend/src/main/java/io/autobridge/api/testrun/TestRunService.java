package io.autobridge.api.testrun;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.config.AutobridgeProperties;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;

/** 시험 결과 요약(D1) · 정기 시험 추이(D2). 값은 AI가 측정해 autobridge_tests · regression에 쓴다. */
@Service
public class TestRunService {
  private static final JsonNodeFactory NODES = JsonNodeFactory.instance;

  /** TestSummary 칸 중 autobridge_tests의 metric(SK)이 될 수 있는 이름. scope는 키에서 채운다. */
  static final List<String> METRICS =
      List.of(
          "measured",
          "accuracy",
          "confidentErrors",
          "detection",
          "tests",
          "onoff",
          "scenarios",
          "models",
          "heatmap",
          "series");

  /** 측정 전 기본값 (계약 D1 예시): 정답표 60줄 × 7칸, 고장 5종, 자동 시험 24항목. */
  static final int GOLD_ROWS = 60;

  static final List<String> HEATMAP_COLS = List.of("번호", "명령", "칸", "형식", "배율", "단위", "이름");
  static final int FAULTS = 5;
  static final int RETEST_ITEMS = 24;

  /** AI finish 단계가 쓰는 시험 보고서 항목의 metric 앞부분 (report#{jobId}). */
  static final String REPORT = "report#";

  static final int MAX_REPORTS = 50;
  static final String SCOPE_PATTERN = "job_[0-9A-HJKMNP-TV-Z]{26}";

  /** AI가 쓰는 ts 형식(UTC ms, …Z)과 같아야 문자열 비교가 시각 비교가 된다. */
  static final DateTimeFormatter TS =
      DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC);

  private static final Map<String, Duration> RANGES =
      Map.of("24h", Duration.ofHours(24), "7d", Duration.ofDays(7));

  private final TestsRepository repository;
  private final String site;

  public TestRunService(TestsRepository repository, AutobridgeProperties properties) {
    this.repository = repository;
    this.site = properties.site();
  }

  /** D1 응답 (계약 TestSummary). 측정 칸은 AI가 정한 모양 그대로. */
  public record TestSummary(
      String scope,
      boolean measured,
      JsonNode accuracy,
      JsonNode confidentErrors,
      JsonNode detection,
      JsonNode tests,
      JsonNode onoff,
      JsonNode scenarios,
      JsonNode models,
      JsonNode heatmap,
      JsonNode series,
      List<Report> reports) {}

  /** 작업별 시험 보고서 한 줄. result는 pass · fail. */
  public record Report(
      String jobId, String deviceName, String result, String checkedAt, String evidenceUrl) {}

  /** D2 응답 (계약 Regression). */
  public record Regression(List<Run> runs, List<Score> evalScores) {}

  public record Run(String ts, JsonNode passRate, JsonNode failed) {}

  public record Score(String ts, JsonNode score) {}

  /** D1: scope의 항목마다 summary[metric] = item[metric]. 항목이 없으면 measured=false 기본값. */
  public TestSummary summary(String scope) {
    String key = scope == null || scope.isBlank() ? "all" : scope;
    if (!key.equals("all") && !key.matches(SCOPE_PATTERN))
      throw ApiException.invalid("scope must be all or a jobId");
    var values = unmeasured();
    var reports = new ArrayList<Report>();
    for (var item : repository.metrics(key)) {
      if (!item.path("metric").isString()) continue;
      String metric = item.get("metric").stringValue();
      if (metric.startsWith(REPORT)) {
        var report = report(item.get("report"));
        if (report != null) reports.add(report);
        continue;
      }
      if (METRICS.contains(metric) && item.has(metric)) values.put(metric, item.get(metric));
    }
    reports.sort(Comparator.comparing(Report::checkedAt).reversed());
    var measured = values.get("measured");
    return new TestSummary(
        key,
        measured != null && measured.isBoolean() && measured.booleanValue(),
        values.get("accuracy"),
        values.get("confidentErrors"),
        values.get("detection"),
        values.get("tests"),
        values.get("onoff"),
        values.get("scenarios"),
        values.get("models"),
        values.get("heatmap"),
        values.get("series"),
        List.copyOf(reports.subList(0, Math.min(MAX_REPORTS, reports.size()))));
  }

  /** 저장된 report {jobId, deviceName, result, checkedAt, evidenceUrl} — 모양이 틀리면 null(건너뜀). */
  static Report report(JsonNode stored) {
    if (stored == null
        || !stored.path("jobId").isString()
        || !stored.path("checkedAt").isString()
        || !List.of("pass", "fail").contains(stored.path("result").asString(""))) return null;
    return new Report(
        stored.get("jobId").stringValue(),
        text(stored.get("deviceName")),
        stored.get("result").stringValue(),
        stored.get("checkedAt").stringValue(),
        text(stored.get("evidenceUrl")));
  }

  private static String text(JsonNode node) {
    return node != null && node.isString() ? node.stringValue() : null;
  }

  /** 측정 전 기본값 (metric 이름 → 값). */
  static Map<String, JsonNode> unmeasured() {
    var values = new LinkedHashMap<String, JsonNode>();
    values.put("measured", NODES.booleanNode(false));
    values.put(
        "accuracy",
        NODES
            .objectNode()
            .putNull("value")
            .put("rows", GOLD_ROWS)
            .put("cells", GOLD_ROWS * HEATMAP_COLS.size()));
    values.put("confidentErrors", NODES.nullNode());
    var detection = NODES.objectNode().put("caught", 0).put("total", FAULTS);
    detection.putArray("matrix");
    values.put("detection", detection);
    values.put("tests", NODES.objectNode().put("passed", 0).put("total", RETEST_ITEMS));
    values.put("onoff", NODES.arrayNode());
    values.put("scenarios", NODES.arrayNode());
    values.put("models", NODES.arrayNode());
    var heatmap = NODES.objectNode();
    heatmap.putArray("rows");
    var cols = heatmap.putArray("cols");
    HEATMAP_COLS.forEach(cols::add);
    heatmap.putArray("wrong");
    values.put("heatmap", heatmap);
    values.put("series", NODES.nullNode());
    return values;
  }

  /** D2: 정기 시험 줄(passRate)은 runs, Agent 평가 줄(score)은 evalScores. 오래된 순. */
  public Regression regression(String range) {
    return regression(range, Instant.now());
  }

  Regression regression(String range, Instant now) {
    Duration window = RANGES.get(range == null || range.isBlank() ? "24h" : range);
    if (window == null) throw ApiException.invalid("range must be 24h or 7d");
    var runs = new ArrayList<Run>();
    var evalScores = new ArrayList<Score>();
    for (var row : repository.regression(site, TS.format(now.minus(window)))) {
      String ts = text(row.get("ts"));
      if (present(row.get("passRate")))
        runs.add(
            new Run(
                ts,
                row.get("passRate"),
                row.path("failed").isArray() ? row.get("failed") : NODES.arrayNode()));
      if (present(row.get("score"))) evalScores.add(new Score(ts, row.get("score")));
    }
    return new Regression(runs, evalScores);
  }

  private static boolean present(JsonNode node) {
    return node != null && !node.isNull();
  }
}
