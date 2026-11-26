package io.autobridge.api.job;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.aws.DynamoJson;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.job.JobTypes.NewJob;
import io.autobridge.api.job.JobTypes.Type;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryResponse;
import software.amazon.awssdk.services.dynamodb.model.TransactWriteItemsRequest;
import software.amazon.awssdk.services.dynamodb.model.UpdateItemRequest;

class JobRepositoryTest {
  final DynamoDbClient db = Mockito.mock(DynamoDbClient.class);
  final JobRepository repository =
      new JobRepository(db, TestJson.ITEMS, TestJson.JSON, TestProps.props());

  @Test
  void recentLogsReadsJobLogsNewestFirstAndReturnsOldestFirst() {
    Mockito.when(db.query(Mockito.any(QueryRequest.class)))
        .thenReturn(
            QueryResponse.builder()
                .items(
                    List.of(
                        TestJson.item(
                            "{'jobId': 'job_1', 'seq': '0002', 'ts': '2026-11-23T01:00:02Z', 'step': 'parse',"
                                + " 'level': 'error', 'message': '실패', 'ttl': 1}"),
                        TestJson.item(
                            "{'jobId': 'job_1', 'seq': '0001', 'ts': '2026-11-23T01:00:01Z', 'step': 'parse',"
                                + " 'level': 'info', 'message': '읽음'}")))
                .build());

    var logs = repository.recentLogs("job_1", 50);

    assertEquals(List.of("읽음", "실패"), logs.stream().map(JobTypes.LogLine::message).toList());
    assertEquals(
        TestJson.tree(
            "{'ts': '2026-11-23T01:00:01Z', 'step': 'parse', 'level': 'info', 'message': '읽음'}"),
        TestJson.tree(logs.getFirst()));
    var captured = ArgumentCaptor.forClass(QueryRequest.class);
    Mockito.verify(db).query(captured.capture());
    assertEquals("autobridge_job_logs", captured.getValue().tableName());
    assertFalse(captured.getValue().scanIndexForward());
    assertEquals(50, captured.getValue().limit());
  }

  @Test
  void reviewsOnlyPendingLowConfidencePointsInOneTransaction() {
    var spied = Mockito.spy(repository);
    // 파이프라인은 jobs.reviewLeft를 쓰지 않음 — 남은 개수는 job_points를 다시 셈
    Mockito.doReturn(1).when(spied).countReviewLeft("job_123");

    assertEquals(1, spied.review("job_123", "point_123", "ok", null, null));

    var captured = ArgumentCaptor.forClass(TransactWriteItemsRequest.class);
    Mockito.verify(db).transactWriteItems(captured.capture());
    assertEquals(2, captured.getValue().transactItems().size());
    var jobUpdate = captured.getValue().transactItems().get(1).update();
    assertEquals("autobridge_jobs", jobUpdate.tableName());
    assertFalse(jobUpdate.conditionExpression().contains("reviewLeft"));
    var stored = ArgumentCaptor.forClass(UpdateItemRequest.class);
    Mockito.verify(db).updateItem(stored.capture());
    assertEquals("1", stored.getValue().expressionAttributeValues().get(":left").n());
    var point = captured.getValue().transactItems().getFirst().update();
    assertEquals("autobridge_job_points", point.tableName());
    assertTrue(point.conditionExpression().contains("confidence = :reviewConfidence"));
    assertTrue(point.expressionAttributeValues().get(":changes").nul());
  }

  @Test
  void createsJobConditionallyAndPreservesNestedValues() {
    var job =
        NewJob.task(
            "job_123",
            "main",
            Type.CHAT,
            "explain",
            JobTypes.Device.summary("PM", "main", "3F", "dev_1"),
            null,
            "dev_1",
            null,
            null);

    repository.create(job);

    var captured = ArgumentCaptor.forClass(PutItemRequest.class);
    Mockito.verify(db).putItem(captured.capture());
    assertEquals("autobridge_jobs", captured.getValue().tableName());
    assertEquals("attribute_not_exists(jobId)", captured.getValue().conditionExpression());
    var item = captured.getValue().item();
    assertEquals("0", item.get("progress").n());
    assertEquals("chat", item.get("type").s());
    assertEquals("main", item.get("device").m().get("site").s());
    // 빈 칸은 쓰지 않는다 (contextJobId · doc …)
    assertFalse(item.containsKey("contextJobId"));
    assertFalse(item.containsKey("doc"));
    var decoded = DynamoJson.node(item);
    assertEquals("dev_1", decoded.at("/device/deviceId").asString());
  }

  @Test
  void queriesRecentJobsBySiteAndEncodesCursor() {
    Mockito.when(db.query(Mockito.any(QueryRequest.class)))
        .thenReturn(
            QueryResponse.builder()
                .items(List.of())
                .lastEvaluatedKey(
                    Map.of(
                        "site", AttributeValue.fromS("main"),
                        "jobId", AttributeValue.fromS("job_9")))
                .build());

    var page = repository.page("main", 20, null, null, null);

    assertEquals(List.of(), page.items());
    var cursor = TestJson.raw(new String(Base64.getUrlDecoder().decode(page.nextCursor())));
    assertEquals(TestJson.tree("{'site': 'main', 'jobId': 'job_9'}"), cursor);
    var captured = ArgumentCaptor.forClass(QueryRequest.class);
    Mockito.verify(db).query(captured.capture());
    assertEquals("byRecent", captured.getValue().indexName());
    assertFalse(captured.getValue().scanIndexForward());

    // 다음 쪽: 커서의 jobId에서 시작
    repository.page("main", 20, page.nextCursor(), null, null);
    Mockito.verify(db, Mockito.times(2)).query(captured.capture());
    assertEquals("job_9", captured.getValue().exclusiveStartKey().get("jobId").s());
  }

  @Test
  void cursorOfOtherSiteOrGarbageIsRejected() {
    var other =
        Base64.getUrlEncoder()
            .withoutPadding()
            .encodeToString("{\"site\":\"other\",\"jobId\":\"job_1\"}".getBytes());
    for (var cursor : List.of(other, "!!!", "e30"))
      assertEquals(
          "VALIDATION_FAILED",
          assertThrows(ApiException.class, () -> repository.page("main", 20, cursor, null, null))
              .code());
    Mockito.verifyNoInteractions(db);
  }
}
