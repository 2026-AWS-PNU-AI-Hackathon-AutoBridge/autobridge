package io.autobridge.api.job;

import io.autobridge.api.aws.DynamoJson;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.Problem;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.job.JobTypes.Job;
import io.autobridge.api.job.JobTypes.LogLine;
import io.autobridge.api.job.JobTypes.NewJob;
import io.autobridge.api.job.JobTypes.SiteCheck;
import io.autobridge.api.job.JobTypes.Status;
import io.autobridge.api.job.JobTypes.Type;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Repository;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.ConditionalCheckFailedException;
import software.amazon.awssdk.services.dynamodb.model.GetItemRequest;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import software.amazon.awssdk.services.dynamodb.model.Select;
import software.amazon.awssdk.services.dynamodb.model.TransactWriteItem;
import software.amazon.awssdk.services.dynamodb.model.TransactWriteItemsRequest;
import software.amazon.awssdk.services.dynamodb.model.TransactionCanceledException;
import software.amazon.awssdk.services.dynamodb.model.Update;
import software.amazon.awssdk.services.dynamodb.model.UpdateItemRequest;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** autobridge_jobs · job_points · job_logs · traces. 진행 칸은 AI가 쓰고, backend는 시작 · 검토 · 승인 칸을 쓴다. */
@Repository
public class JobRepository {
  /** review 대상 포인트의 confidence 값, 검토 전 reviewStatus 값. */
  static final String REVIEW_CONFIDENCE = "review";

  static final String PENDING = "pending";

  private final DynamoDbClient db;
  private final DynamoJson items;
  private final JsonMapper json;
  private final String jobs;
  private final String points;
  private final String logs;
  private final String traces;

  public JobRepository(
      DynamoDbClient db, DynamoJson items, JsonMapper json, AutobridgeProperties properties) {
    this.db = db;
    this.items = items;
    this.json = json;
    this.jobs = properties.table("jobs");
    this.points = properties.table("job_points");
    this.logs = properties.table("job_logs");
    this.traces = properties.table("traces");
  }

  public void create(NewJob job) {
    try {
      db.putItem(
          PutItemRequest.builder()
              .tableName(jobs)
              .item(items.item(job))
              .conditionExpression("attribute_not_exists(jobId)")
              .build());
    } catch (ConditionalCheckFailedException error) {
      throw ApiException.conflict("Job already exists");
    }
  }

  /** 없으면 404. */
  public Job get(String jobId) {
    var item =
        db.getItem(
                GetItemRequest.builder()
                    .tableName(jobs)
                    .key(key(jobId))
                    .consistentRead(true)
                    .build())
            .item();
    if (item == null || item.isEmpty()) throw ApiException.notFound("Job not found");
    return items.read(item, Job.class);
  }

  /** job_points 한 줄 (모양은 AI가 정한다). 없으면 404. */
  public JsonNode getPoint(String jobId, String pointId) {
    var item =
        db.getItem(
                GetItemRequest.builder()
                    .tableName(points)
                    .key(
                        Map.of(
                            "jobId",
                            AttributeValue.fromS(jobId),
                            "pointId",
                            AttributeValue.fromS(pointId)))
                    .build())
            .item();
    if (item == null || item.isEmpty()) throw ApiException.notFound("Point not found");
    return DynamoJson.node(item);
  }

  /**
   * B2 — review 대상(confidence=review)이고 아직 pending인 포인트 하나의 결과를 저장한다. 작업이 review가 아니거나 이미 검토한 포인트면
   * 409. 남은 수(reviewLeft)를 다시 세어 돌려준다.
   */
  public int review(String jobId, String pointId, String status, String note, JsonNode changes) {
    var pointValues = new LinkedHashMap<String, AttributeValue>();
    pointValues.put(":status", AttributeValue.fromS(status));
    pointValues.put(":pending", AttributeValue.fromS(PENDING));
    pointValues.put(":reviewConfidence", AttributeValue.fromS(REVIEW_CONFIDENCE));
    pointValues.put(
        ":note",
        note == null ? AttributeValue.builder().nul(true).build() : AttributeValue.fromS(note));
    pointValues.put(":changes", DynamoJson.attribute(changes));
    var point =
        Update.builder()
            .tableName(points)
            .key(
                Map.of(
                    "jobId", AttributeValue.fromS(jobId), "pointId", AttributeValue.fromS(pointId)))
            .conditionExpression(
                "attribute_exists(jobId) AND reviewStatus = :pending AND confidence = :reviewConfidence")
            .updateExpression(
                "SET reviewStatus = :status, reviewNote = :note, editedChanges = :changes")
            .expressionAttributeValues(pointValues)
            .build();
    var job =
        Update.builder()
            .tableName(jobs)
            .key(key(jobId))
            // reviewLeft는 저장값이 아니라 job_points에서 셈 — 파이프라인이 review로 올릴 때
            // jobs.reviewLeft를 쓰지 않으므로 저장값을 조건으로 걸지 않음. 같은 포인트 두 번은 포인트 조건이 막음
            .conditionExpression("#status = :review")
            .updateExpression("SET updatedAt = :now")
            .expressionAttributeNames(Map.of("#status", "status"))
            .expressionAttributeValues(
                Map.of(
                    ":review",
                    AttributeValue.fromS(Status.REVIEW.value()),
                    ":now",
                    AttributeValue.fromS(Instant.now().toString())))
            .build();
    try {
      db.transactWriteItems(
          TransactWriteItemsRequest.builder()
              .transactItems(
                  TransactWriteItem.builder().update(point).build(),
                  TransactWriteItem.builder().update(job).build())
              .build());
    } catch (TransactionCanceledException error) {
      throw ApiException.conflict("Job is not in review or point was already reviewed");
    }
    int left = countReviewLeft(jobId);
    storeReviewLeft(jobId, left);
    return left;
  }

  /** 센 reviewLeft를 jobs에 적음 (계산 결과만 — 판단은 늘 job_points를 다시 셈). */
  public void storeReviewLeft(String jobId, int left) {
    db.updateItem(
        UpdateItemRequest.builder()
            .tableName(jobs)
            .key(key(jobId))
            .conditionExpression("attribute_exists(jobId)")
            .updateExpression("SET reviewLeft = :left")
            .expressionAttributeValues(
                Map.of(":left", AttributeValue.fromN(Integer.toString(left))))
            .build());
  }

  /** reviewLeft — job_points에서 confidence=review AND reviewStatus=pending인 줄을 다시 센다. */
  public int countReviewLeft(String jobId) {
    var request =
        QueryRequest.builder()
            .tableName(points)
            .keyConditionExpression("jobId = :jobId")
            .filterExpression("confidence = :review AND reviewStatus = :pending")
            .expressionAttributeValues(
                Map.of(
                    ":jobId", AttributeValue.fromS(jobId),
                    ":review", AttributeValue.fromS(REVIEW_CONFIDENCE),
                    ":pending", AttributeValue.fromS(PENDING)))
            .select(Select.COUNT)
            .consistentRead(true)
            .build();
    return db.queryPaginator(request).stream().mapToInt(page -> page.count()).sum();
  }

  /** B3 — device.deviceId가 null일 때만 한 번 정한다. 이미 정해졌으면 false. */
  public boolean assignDeviceId(String jobId, String deviceId) {
    try {
      db.updateItem(
          UpdateItemRequest.builder()
              .tableName(jobs)
              .key(key(jobId))
              .updateExpression("SET #d.deviceId = :id")
              .conditionExpression(
                  "#s = :review AND (attribute_not_exists(#d.deviceId)"
                      + " OR attribute_type(#d.deviceId, :null))")
              .expressionAttributeNames(Map.of("#s", "status", "#d", "device"))
              .expressionAttributeValues(
                  Map.of(
                      ":id", AttributeValue.fromS(deviceId),
                      ":review", AttributeValue.fromS(Status.REVIEW.value()),
                      ":null", AttributeValue.fromS("NULL")))
              .build());
      return true;
    } catch (ConditionalCheckFailedException taken) {
      return false;
    }
  }

  /** B3 — review → approved, siteChecks가 있으면 함께 저장. 이미 approved면(동시 승인) false. */
  public boolean approve(String jobId, List<SiteCheck> siteChecks) {
    var values = new LinkedHashMap<String, AttributeValue>();
    values.put(":approved", AttributeValue.fromS(Status.APPROVED.value()));
    values.put(":review", AttributeValue.fromS(Status.REVIEW.value()));
    values.put(":zero", AttributeValue.fromN("0"));
    values.put(":now", AttributeValue.fromS(Instant.now().toString()));
    String update = "SET #s = :approved, reviewLeft = :zero, updatedAt = :now";
    if (siteChecks != null) {
      values.put(":checks", items.attribute(siteChecks));
      update += ", siteChecks = :checks";
    }
    try {
      db.updateItem(
          UpdateItemRequest.builder()
              .tableName(jobs)
              .key(key(jobId))
              .updateExpression(update)
              .conditionExpression("#s = :review")
              .expressionAttributeNames(Map.of("#s", "status"))
              .expressionAttributeValues(values)
              .build());
      return true;
    } catch (ConditionalCheckFailedException changed) {
      if (get(jobId).status() == Status.APPROVED) return false;
      throw ApiException.conflict("Job is not in review");
    }
  }

  public void setExecutionId(String jobId, String executionId) {
    db.updateItem(
        UpdateItemRequest.builder()
            .tableName(jobs)
            .key(key(jobId))
            .updateExpression("SET executionId = :executionId")
            .conditionExpression("attribute_exists(jobId) AND #s = :queued")
            .expressionAttributeNames(Map.of("#s", "status"))
            .expressionAttributeValues(
                Map.of(
                    ":executionId",
                    AttributeValue.fromS(executionId),
                    ":queued",
                    AttributeValue.fromS(Status.QUEUED.value())))
            .build());
  }

  /** 시작하지 못한 작업 — queued → failed, error에 Problem. */
  public void failStart(String jobId, Problem problem) {
    db.updateItem(
        UpdateItemRequest.builder()
            .tableName(jobs)
            .key(key(jobId))
            .updateExpression("SET #s = :failed, #e = :error, updatedAt = :now")
            .conditionExpression("attribute_exists(jobId) AND #s = :queued")
            .expressionAttributeNames(Map.of("#s", "status", "#e", "error"))
            .expressionAttributeValues(
                Map.of(
                    ":failed",
                    AttributeValue.fromS(Status.FAILED.value()),
                    ":queued",
                    AttributeValue.fromS(Status.QUEUED.value()),
                    ":error",
                    items.attribute(problem),
                    ":now",
                    AttributeValue.fromS(Instant.now().toString())))
            .build());
  }

  /** A7 한 쪽 — nextCursor는 다음 쪽 시작 키(site · jobId)를 base64url JSON으로. */
  public record Page(List<Job> items, String nextCursor) {}

  private record Cursor(String site, String jobId) {}

  public Page page(String site, int limit, String cursor, Status status, Type type) {
    var values = new LinkedHashMap<String, AttributeValue>();
    values.put(":site", AttributeValue.fromS(site));
    var request =
        QueryRequest.builder()
            .tableName(jobs)
            .indexName("byRecent")
            .keyConditionExpression("site = :site")
            .scanIndexForward(false)
            .limit(limit);
    var filters = new ArrayList<String>();
    var names = new LinkedHashMap<String, String>();
    if (status != null) {
      filters.add("#status = :status");
      names.put("#status", "status");
      values.put(":status", AttributeValue.fromS(status.value()));
    }
    if (type != null) {
      filters.add("#type = :type");
      names.put("#type", "type");
      values.put(":type", AttributeValue.fromS(type.value()));
    }
    if (!filters.isEmpty())
      request.filterExpression(String.join(" AND ", filters)).expressionAttributeNames(names);
    request.expressionAttributeValues(values);
    if (cursor != null && !cursor.isBlank()) {
      var start = decode(cursor, site);
      request.exclusiveStartKey(
          Map.of("site", AttributeValue.fromS(site), "jobId", AttributeValue.fromS(start.jobId())));
    }
    var response = db.query(request.build());
    String nextCursor = null;
    if (response.hasLastEvaluatedKey() && !response.lastEvaluatedKey().isEmpty()) {
      var last = response.lastEvaluatedKey();
      nextCursor =
          Base64.getUrlEncoder()
              .withoutPadding()
              .encodeToString(
                  json.writeValueAsBytes(new Cursor(last.get("site").s(), last.get("jobId").s())));
    }
    return new Page(
        response.items().stream().map(item -> items.read(item, Job.class)).toList(), nextCursor);
  }

  /** 커서는 이 사이트의 {site, jobId} 두 칸이어야 한다. 아니면 400. */
  private Cursor decode(String cursor, String site) {
    try {
      var decoded = json.readTree(Base64.getUrlDecoder().decode(cursor));
      if (decoded.isObject()
          && decoded.size() == 2
          && site.equals(decoded.path("site").asString(null))
          && decoded.path("jobId").isString())
        return new Cursor(site, decoded.get("jobId").stringValue());
    } catch (IllegalArgumentException | JacksonException broken) {
      // 아래에서 400
    }
    throw ApiException.invalid("Invalid cursor");
  }

  /** 작업의 job_points 전부 — LastEvaluatedKey가 없을 때까지 모든 페이지 (A5 include=points · B3 승인 기록). */
  public List<JsonNode> allPoints(String jobId) {
    var result = new ArrayList<JsonNode>();
    db.queryPaginator(
            QueryRequest.builder()
                .tableName(points)
                .keyConditionExpression("jobId = :jobId")
                .expressionAttributeValues(Map.of(":jobId", AttributeValue.fromS(jobId)))
                .consistentRead(true)
                .build())
        .items()
        .forEach(item -> result.add(DynamoJson.node(item)));
    return result;
  }

  /** A5 logs — autobridge_job_logs의 최근 limit줄(seq 큰 것부터 읽어 오래된 순으로). */
  public List<LogLine> recentLogs(String jobId, int limit) {
    var rows =
        db.query(
                QueryRequest.builder()
                    .tableName(logs)
                    .keyConditionExpression("jobId = :jobId")
                    .expressionAttributeValues(Map.of(":jobId", AttributeValue.fromS(jobId)))
                    .scanIndexForward(false)
                    .limit(limit)
                    .build())
            .items();
    var result = new ArrayList<LogLine>();
    for (int i = rows.size() - 1; i >= 0; i--) result.add(items.read(rows.get(i), LogLine.class));
    return result;
  }

  /** A6 — 작업의 traces 줄 전부. 수리 3회 × 단계별 span이면 한 페이지(1MB)를 넘을 수 있어 끝까지 읽는다. */
  public List<JsonNode> traces(String jobId) {
    var result = new ArrayList<JsonNode>();
    db.queryPaginator(
            QueryRequest.builder()
                .tableName(traces)
                .keyConditionExpression("jobId = :jobId")
                .expressionAttributeValues(Map.of(":jobId", AttributeValue.fromS(jobId)))
                .build())
        .items()
        .forEach(item -> result.add(DynamoJson.node(item)));
    return result;
  }

  private static Map<String, AttributeValue> key(String jobId) {
    return Map.of("jobId", AttributeValue.fromS(jobId));
  }
}
