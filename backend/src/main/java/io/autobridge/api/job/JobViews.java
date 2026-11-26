package io.autobridge.api.job;

import io.autobridge.api.job.JobTypes.Job;
import io.autobridge.api.job.JobTypes.LogLine;
import io.autobridge.api.job.JobTypes.SiteCheck;
import io.autobridge.api.job.JobTypes.Status;
import io.autobridge.api.job.JobTypes.Type;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;

/**
 * 작업 응답 모양 (계약 Job · JobList · Trace). 저장용 칸(sk · ttl 등)은 내보내지 않는다. 저장 항목에 칸이 없거나 null이면 계약 기본값을
 * 준다.
 */
public final class JobViews {
  private JobViews() {}

  private static final JsonNodeFactory NODES = JsonNodeFactory.instance;
  static final int MAX_LOGS = 50;

  /**
   * 칸이 없을 때의 기본값: progress {done 0, total 6} · tokens {input 0, output 0} · repair {attempt 0, max
   * 3, idle}.
   */
  static final JsonNode START = NODES.objectNode().put("done", 0).put("total", 6);

  static final JsonNode NO_TOKENS = NODES.objectNode().put("input", 0).put("output", 0);
  static final JsonNode IDLE =
      NODES.objectNode().put("attempt", 0).put("max", 3).put("state", "idle");

  /** Job.device · JobList에 보이는 설비 요약. */
  public record DeviceView(String name, String site, String floor, String deviceId) {}

  public record DocView(String docKey, String fileName, String docType) {}

  /** A5. points는 include=points일 때만 채운다. logs는 job_logs의 최근 50줄. */
  public record Detail(
      String jobId,
      Type type,
      Status status,
      String createdAt,
      String updatedAt,
      JsonNode result,
      JsonNode error,
      String executionId,
      String step,
      JsonNode progress,
      DeviceView device,
      DocView doc,
      String mode,
      String source,
      boolean fromCache,
      Number elapsedS,
      JsonNode tokens,
      Number costUsd,
      JsonNode repair,
      int reviewLeft,
      JsonNode conflicts,
      List<LogLine> logs,
      List<JsonNode> points,
      List<SiteCheck> siteChecks) {
    Detail with(int reviewLeft, List<LogLine> logs, List<JsonNode> points) {
      return new Detail(
          jobId,
          type,
          status,
          createdAt,
          updatedAt,
          result,
          error,
          executionId,
          step,
          progress,
          device,
          doc,
          mode,
          source,
          fromCache,
          elapsedS,
          tokens,
          costUsd,
          repair,
          reviewLeft,
          conflicts,
          logs,
          points,
          siteChecks);
    }
  }

  /** A7 한 줄. stage는 A5 step과 같은 값(대기 중이면 null). */
  public record Summary(
      String jobId,
      Type type,
      Status status,
      String updatedAt,
      String deviceName,
      JsonNode progress,
      String source,
      String createdAt,
      String stage,
      JsonNode tokens,
      Number costUsd) {}

  public record JobList(List<Summary> items, String nextCursor) {}

  /** A6. 시도마다 실패 · span · 근거 · patch · 재시험. traceUrl은 아직 없다(null). */
  public record Trace(String jobId, List<Attempt> attempts, String traceUrl) {}

  public record Attempt(
      int attempt,
      JsonNode failure,
      List<JsonNode> spans,
      JsonNode evidence,
      JsonNode patch,
      JsonNode retest) {}

  public static Detail detail(Job stored) {
    return new Detail(
        stored.jobId(),
        stored.type(),
        stored.status(),
        stored.createdAt(),
        stored.updatedAt(),
        nullable(stored.result()),
        nullable(stored.error()),
        stored.executionId(),
        step(stored),
        progress(stored),
        deviceView(stored.device()),
        docView(stored.doc()),
        stored.mode() == null ? "fresh" : stored.mode(),
        source(stored),
        Boolean.TRUE.equals(stored.fromCache()),
        stored.elapsedS() == null ? 0 : stored.elapsedS(),
        tokens(stored),
        stored.costUsd() == null ? 0 : stored.costUsd(),
        object(stored.repair(), IDLE),
        stored.reviewLeft() == null ? 0 : stored.reviewLeft(),
        stored.conflicts() != null && stored.conflicts().isArray()
            ? stored.conflicts()
            : NODES.arrayNode(),
        lastLogs(stored.logs()),
        List.of(),
        stored.siteChecks());
  }

  public static Summary summary(Job stored) {
    var device = stored.deviceOrNull();
    return new Summary(
        stored.jobId(),
        stored.type(),
        stored.status(),
        stored.updatedAt(),
        device == null ? null : device.name(),
        progress(stored),
        source(stored),
        stored.createdAt() == null ? stored.updatedAt() : stored.createdAt(),
        step(stored),
        tokens(stored),
        stored.costUsd() == null ? 0 : stored.costUsd());
  }

  /**
   * A6 — traces 줄(sk = 시도#순번 순서)을 시도별로 묶는다. 시도의 patch · 근거는 받아들인 patch_profile 줄, retest는 고친 뒤 재시험
   * 줄에 있다. 첫 줄(seq 1)은 고치기 전 시험이라 retest로 쓰지 않는다. 나중 값이 이긴다.
   */
  static Trace trace(String jobId, List<JsonNode> rows) {
    var attempts = new TreeMap<Integer, AttemptBuilder>();
    for (var row : rows) {
      int number = row.path("attempt").isNumber() ? row.get("attempt").intValue() : 1;
      var attempt =
          attempts.computeIfAbsent(number, n -> new AttemptBuilder(n, row.get("failure")));
      boolean firstTest = row.path("seq").isNumber() && row.get("seq").intValue() == 1;
      if (present(row.get("evidence"))) attempt.evidence = row.get("evidence");
      if (present(row.get("patch"))) attempt.patch = row.get("patch");
      if (present(row.get("retest")) && !firstTest) attempt.retest = row.get("retest");
      if (row.path("spans").isArray()) {
        attempt.spans = new ArrayList<>();
        row.get("spans").values().forEach(attempt.spans::add);
      } else if (row.has("seq")) attempt.spans.add(span(row));
    }
    return new Trace(jobId, attempts.values().stream().map(AttemptBuilder::build).toList(), null);
  }

  private static final List<String> SPAN_FIELDS =
      List.of("seq", "tool", "kind", "startMs", "durMs", "tokens", "summary", "result");

  private static JsonNode span(JsonNode row) {
    var span = NODES.objectNode();
    for (var key : SPAN_FIELDS) span.set(key, row.has(key) ? row.get(key) : NODES.nullNode());
    return span;
  }

  private static final class AttemptBuilder {
    final int attempt;
    final JsonNode failure;
    List<JsonNode> spans = new ArrayList<>();
    JsonNode evidence;
    JsonNode patch;
    JsonNode retest;

    AttemptBuilder(int attempt, JsonNode failure) {
      this.attempt = attempt;
      this.failure = failure == null ? NODES.stringNode("") : failure;
    }

    Attempt build() {
      return new Attempt(attempt, failure, List.copyOf(spans), evidence, patch, retest);
    }
  }

  private static boolean present(JsonNode node) {
    return node != null && !node.isNull();
  }

  private static String step(Job stored) {
    return "queued".equals(stored.step()) ? null : stored.step();
  }

  private static String source(Job stored) {
    return stored.source() == null ? "web" : stored.source();
  }

  private static JsonNode progress(Job stored) {
    return stored.progress() != null && stored.progress().isObject() ? stored.progress() : START;
  }

  private static JsonNode tokens(Job stored) {
    return object(stored.tokens(), NO_TOKENS);
  }

  private static JsonNode object(JsonNode stored, JsonNode fallback) {
    return stored != null && stored.isObject() ? stored : fallback;
  }

  private static JsonNode nullable(JsonNode node) {
    return present(node) ? node : null;
  }

  /** 작업 항목에 남은 옛 logs (job_logs가 생기기 전) — 최근 50줄. */
  private static List<LogLine> lastLogs(JsonNode logs) {
    if (logs == null || !logs.isArray()) return List.of();
    var all = new ArrayList<LogLine>();
    logs.values()
        .forEach(line ->
            all.add(
                new LogLine(
                    text(line, "ts"),
                    text(line, "step"),
                    text(line, "level"),
                    text(line, "message"))));
    return List.copyOf(all.subList(Math.max(0, all.size() - MAX_LOGS), all.size()));
  }

  /** 네 칸이 모두 있으면(null 값 포함) 그 네 칸만, 아니면 null. */
  private static DeviceView deviceView(JsonNode device) {
    if (!has(device, "name", "site", "floor", "deviceId")) return null;
    return new DeviceView(
        text(device, "name"),
        text(device, "site"),
        text(device, "floor"),
        text(device, "deviceId"));
  }

  private static DocView docView(JsonNode doc) {
    if (!has(doc, "docKey", "fileName", "docType")) return null;
    return new DocView(text(doc, "docKey"), text(doc, "fileName"), text(doc, "docType"));
  }

  private static boolean has(JsonNode value, String... keys) {
    if (value == null || !value.isObject()) return false;
    for (var key : keys) if (!value.has(key)) return false;
    return true;
  }

  private static String text(JsonNode node, String key) {
    var value = node.get(key);
    return value == null || value.isNull() ? null : value.asString();
  }
}
