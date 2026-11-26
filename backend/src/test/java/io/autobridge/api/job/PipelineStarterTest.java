package io.autobridge.api.job;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import io.autobridge.api.Contracts;
import io.autobridge.api.ai.AiApiClient;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import software.amazon.awssdk.services.sfn.SfnClient;
import software.amazon.awssdk.services.sfn.model.ExecutionAlreadyExistsException;
import software.amazon.awssdk.services.sfn.model.StartExecutionRequest;
import software.amazon.awssdk.services.sfn.model.StartExecutionResponse;

class PipelineStarterTest {
  static final String ARN = "arn:aws:states:ap-northeast-2:123456789012:stateMachine:pipeline";

  @Test
  void localModeCallsAiPipelineWithoutStepFunctions() {
    var sfn = Mockito.mock(SfnClient.class);
    var ai = Mockito.mock(AiApiClient.class);
    var starter = new PipelineStarter(sfn, ai, TestJson.JSON, TestProps.props());

    assertNull(starter.start("job_123"));

    var input = ArgumentCaptor.forClass(Object.class);
    Mockito.verify(ai)
        .post(Mockito.eq("/v1/local/pipeline"), input.capture(), Mockito.eq(Duration.ofSeconds(3)));
    assertEquals(
        TestJson.tree("{'jobId': 'job_123', 'entry': 'full', 'fault': null, 'deviceId': null}"),
        TestJson.tree(input.getValue()));
    Mockito.verifyNoInteractions(sfn);
  }

  @Test
  void faultMessageIncludesDeviceAndFaultObject() throws Exception {
    var ai = Mockito.mock(AiApiClient.class);
    var starter =
        new PipelineStarter(Mockito.mock(SfnClient.class), ai, TestJson.JSON, TestProps.props());
    var input =
        new PipelineStarter.Input(
            "job_123", PipelineStarter.Entry.TWIN_TEST, new JobTypes.Fault("word_swap"), "dev_123");
    starter.start(input);
    Mockito.verify(ai).post(Mockito.eq("/v1/local/pipeline"), Mockito.eq(input), Mockito.any());
    assertEquals(
        TestJson.tree(
            "{'jobId': 'job_123', 'entry': 'twin_test', 'fault': {'type': 'word_swap'}, 'deviceId': 'dev_123'}"),
        TestJson.tree(input));
    Contracts.assertMessage("PipelineInput", input);
  }

  @Test
  void stepFunctionsExecutionIsNamedAfterJob() {
    var sfn = Mockito.mock(SfnClient.class);
    Mockito.when(sfn.startExecution(Mockito.any(StartExecutionRequest.class)))
        .thenReturn(StartExecutionResponse.builder().executionArn("arn:execution").build());
    var starter =
        new PipelineStarter(
            sfn, Mockito.mock(AiApiClient.class), TestJson.JSON, TestProps.pipeline(ARN));

    assertEquals("arn:execution", starter.start("job_123"));
    var request = ArgumentCaptor.forClass(StartExecutionRequest.class);
    Mockito.verify(sfn).startExecution(request.capture());
    assertEquals("job_123", request.getValue().name());
    assertEquals("full", TestJson.raw(request.getValue().input()).path("entry").asString());
  }

  @Test
  void existingExecutionIsSuccessfulRetry() {
    var sfn = Mockito.mock(SfnClient.class);
    Mockito.when(sfn.startExecution(Mockito.any(StartExecutionRequest.class)))
        .thenThrow(ExecutionAlreadyExistsException.builder().message("already started").build());
    var starter =
        new PipelineStarter(
            sfn, Mockito.mock(AiApiClient.class), TestJson.JSON, TestProps.pipeline(ARN));
    assertEquals(
        "arn:aws:states:ap-northeast-2:123456789012:execution:pipeline:job_123",
        starter.start("job_123"));
  }
}
