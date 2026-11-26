package io.autobridge.api.job;

import com.fasterxml.jackson.annotation.JsonValue;
import io.autobridge.api.ai.AiApiClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.job.JobTypes.Fault;
import java.time.Duration;
import java.util.Locale;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.services.sfn.SfnClient;
import software.amazon.awssdk.services.sfn.model.ExecutionAlreadyExistsException;
import software.amazon.awssdk.services.sfn.model.StartExecutionRequest;
import tools.jackson.databind.json.JsonMapper;

/**
 * 파이프라인 시작. 운영은 Step Functions(실행 이름 = jobId라 같은 작업은 한 번만), 로컬은 ai-api I7. 시작하지 못하면 502
 * UPSTREAM_AI_FAILED (로컬 I7이 3초를 넘기면 504 UPSTREAM_TIMEOUT).
 */
@Service
public class PipelineStarter {
  static final Duration LOCAL_TIMEOUT = Duration.ofSeconds(3);
  private final SfnClient sfn;
  private final AiApiClient ai;
  private final JsonMapper json;
  private final String arn;

  public PipelineStarter(
      SfnClient sfn, AiApiClient ai, JsonMapper json, AutobridgeProperties properties) {
    this.sfn = sfn;
    this.ai = ai;
    this.json = json;
    this.arn = properties.sfnPipelineArn();
  }

  /** 파이프라인 입구 (메시지 계약 PipelineInput.entry). */
  public enum Entry {
    FULL,
    TWIN_TEST;

    @JsonValue
    public String value() {
      return name().toLowerCase(Locale.ROOT);
    }
  }

  /** 메시지 계약 PipelineInput. */
  public record Input(String jobId, Entry entry, Fault fault, String deviceId) {}

  /** 연동 작업 전체 단계. 실행 ARN을 돌려준다(로컬이면 null). */
  public String start(String jobId) {
    return start(new Input(jobId, Entry.FULL, null, null));
  }

  public String start(Input input) {
    if (arn.isBlank()) {
      ai.post("/v1/local/pipeline", input, LOCAL_TIMEOUT);
      return null;
    }
    try {
      return sfn.startExecution(
              StartExecutionRequest.builder()
                  .stateMachineArn(arn)
                  .name(input.jobId())
                  .input(json.writeValueAsString(input))
                  .build())
          .executionArn();
    } catch (ExecutionAlreadyExistsException alreadyStarted) {
      return arn.replace(":stateMachine:", ":execution:") + ":" + input.jobId();
    } catch (SdkException error) {
      throw new ApiException(ErrorCode.UPSTREAM_AI_FAILED, "Pipeline could not start", error);
    }
  }
}
