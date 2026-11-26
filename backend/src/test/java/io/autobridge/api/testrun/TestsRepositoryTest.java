package io.autobridge.api.testrun;

import static org.junit.jupiter.api.Assertions.assertEquals;

import io.autobridge.api.support.TestProps;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryResponse;

class TestsRepositoryTest {
  @Test
  void metricsQueriesScopeAcrossPages() {
    var db = Mockito.mock(DynamoDbClient.class);
    var next = Map.of("scope", AttributeValue.fromS("all"), "metric", AttributeValue.fromS("a"));
    Mockito.when(db.query(Mockito.any(QueryRequest.class)))
        .thenReturn(
            QueryResponse.builder()
                .items(List.of(Map.of("metric", AttributeValue.fromS("accuracy"))))
                .lastEvaluatedKey(next)
                .build())
        .thenReturn(
            QueryResponse.builder()
                .items(List.of(Map.of("metric", AttributeValue.fromS("tests"))))
                .build());

    var items = new TestsRepository(db, TestProps.props()).metrics("all");

    assertEquals(2, items.size());
    var captured = ArgumentCaptor.forClass(QueryRequest.class);
    Mockito.verify(db, Mockito.times(2)).query(captured.capture());
    assertEquals("autobridge_tests", captured.getAllValues().getFirst().tableName());
    assertEquals(next, captured.getAllValues().getLast().exclusiveStartKey());
  }

  @Test
  void regressionQueriesSiteFromSinceInTimeOrder() {
    var db = Mockito.mock(DynamoDbClient.class);
    Mockito.when(db.query(Mockito.any(QueryRequest.class)))
        .thenReturn(QueryResponse.builder().build());

    new TestsRepository(db, TestProps.props()).regression("main", "2026-11-20T06:00:00.000Z");

    var captured = ArgumentCaptor.forClass(QueryRequest.class);
    Mockito.verify(db).query(captured.capture());
    var request = captured.getValue();
    assertEquals("autobridge_regression", request.tableName());
    assertEquals("#site = :site AND #ts >= :since", request.keyConditionExpression());
    assertEquals("2026-11-20T06:00:00.000Z", request.expressionAttributeValues().get(":since").s());
    assertEquals(true, request.scanIndexForward());
  }
}
