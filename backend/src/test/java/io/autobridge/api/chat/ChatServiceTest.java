package io.autobridge.api.chat;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.Contracts;
import io.autobridge.api.ai.AiApiClient;
import io.autobridge.api.common.Problem;
import io.autobridge.api.job.JobLauncher;
import io.autobridge.api.job.JobRepository;
import io.autobridge.api.job.JobTypes.NewJob;
import io.autobridge.api.job.JobTypes.Type;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.support.TestValidation;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;

class ChatServiceTest {
  final JobRepository jobs = Mockito.mock(JobRepository.class);
  final AiApiClient ai = Mockito.mock(AiApiClient.class);
  final ChatService service = new ChatService(new JobLauncher(jobs), ai, TestProps.props());

  @Test
  void startsQueuedChatWithContext() throws Exception {
    var accepted = service.start(new ChatService.ChatRequest("explain", "job_ctx", "dev_1", "bms"));

    assertTrue(accepted.location().startsWith("/api/v1/jobs/job_"));
    Contracts.assertResponse("E1", "post", "/v1/chat", 202, accepted);
    var captured = ArgumentCaptor.forClass(NewJob.class);
    Mockito.verify(jobs).create(captured.capture());
    var job = captured.getValue();
    assertEquals(Type.CHAT, job.type());
    assertEquals("dev_1", job.deviceId());
    assertEquals("job_ctx", job.contextJobId());
    assertEquals("queued", job.step());
    var task = ArgumentCaptor.forClass(Object.class);
    Mockito.verify(ai).post(Mockito.eq("/v1/chat"), task.capture(), Mockito.any());
    var sent = TestJson.tree(task.getValue());
    assertEquals("explain", sent.path("prompt").asString());
    assertEquals("job_ctx", sent.path("contextJobId").asString());
    assertFalse(sent.has("mode")); // 대화는 mode를 보내지 않는다
    // 대화 작업 항목에는 문서 · 연결 칸이 없다 (빈 칸은 쓰지 않음)
    var stored = TestJson.tree(job);
    assertFalse(stored.has("doc"));
    assertFalse(stored.has("connection"));
  }

  @Test
  void promptMustBeTextUpToContractLength() {
    assertEquals(
        Set.of("prompt"),
        TestValidation.invalid(new ChatService.ChatRequest(" ", null, null, "x")));
    assertEquals(
        Set.of("prompt"),
        TestValidation.invalid(
            new ChatService.ChatRequest(
                "가".repeat(ChatService.MAX_PROMPT + 1), null, null, "bms")));
    assertEquals(
        Set.of(), TestValidation.invalid(new ChatService.ChatRequest("why", null, null, "bms")));
  }

  @Test
  void marksJobFailedWhenAiCannotStart() {
    Mockito.when(ai.post(Mockito.eq("/v1/chat"), Mockito.any(), Mockito.any()))
        .thenThrow(new IllegalStateException("AI unavailable"));

    assertThrows(
        IllegalStateException.class,
        () -> service.start(new ChatService.ChatRequest("explain", null, null, "bms")));

    var problem = ArgumentCaptor.forClass(Problem.class);
    Mockito.verify(jobs).failStart(Mockito.anyString(), problem.capture());
    assertEquals("UPSTREAM_AI_FAILED", problem.getValue().code());
    assertEquals("Chat could not start", problem.getValue().detail());
  }
}
