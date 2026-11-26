package io.autobridge.api.chat;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.autobridge.api.ai.AiApiClient;
import io.autobridge.api.common.Ids;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.job.JobLauncher;
import io.autobridge.api.job.JobTypes.Accepted;
import io.autobridge.api.job.JobTypes.NewJob;
import io.autobridge.api.job.JobTypes.Type;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import org.springframework.stereotype.Service;

/**
 * Agent 대화 시작 (E1) — 작업(type=chat)을 만들고 ai-api I3에 넘긴다. 진단 시작(E6)도 같은 I3를 {@link #send}로 쓴다. 답은 A5의
 * result로 본다.
 */
@Service
public class ChatService {
  public static final int MAX_PROMPT = 2000;
  static final Duration START_TIMEOUT = Duration.ofSeconds(3);
  private final JobLauncher launcher;
  private final AiApiClient ai;
  private final String site;

  public ChatService(JobLauncher launcher, AiApiClient ai, AutobridgeProperties properties) {
    this.launcher = launcher;
    this.ai = ai;
    this.site = properties.site();
  }

  /** E1 요청 (계약 ChatRequest). jobId는 대화가 가리키는 작업(맥락), deviceId는 설비. */
  public record ChatRequest(
      @NotBlank @Size(max = MAX_PROMPT) String prompt,
      String jobId,
      String deviceId,
      String screen) {}

  /** I3 요청 (내부 계약 ChatTask). mode는 진단(diagnosis)일 때만 보낸다. */
  public record Task(
      String jobId,
      String prompt,
      String contextJobId,
      String deviceId,
      String screen,
      @JsonInclude(JsonInclude.Include.NON_NULL) String mode) {}

  public Accepted start(ChatRequest body) {
    String jobId = Ids.next("job_");
    var job =
        NewJob.task(
            jobId, site, Type.CHAT, body.prompt(), null, body.jobId(), body.deviceId(), null, null);
    var task = new Task(jobId, body.prompt(), body.jobId(), body.deviceId(), body.screen(), null);
    return send(job, task, "Chat could not start");
  }

  /** 작업 저장 → I3 호출 → 202. 시작하지 못하면 작업을 failed로 남기고 오류를 그대로 낸다. */
  public Accepted send(NewJob job, Task task, String failure) {
    return launcher.launch(
        job,
        () -> {
          ai.post("/v1/chat", task, START_TIMEOUT);
          return null;
        },
        failure);
  }
}
