package io.autobridge.api.ai;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import java.time.Duration;
import org.springframework.stereotype.Component;

/** I4 프로파일 확정 — 같은 jobId로 다시 부르면 새 판을 만들지 않고 첫 결과를 준다(B3 승인 · B4 산출물이 같이 쓴다). */
@Component
public class ProfileFinalizer {
  /** ai-api 한도(20초)보다 조금 길게. */
  static final Duration TIMEOUT = Duration.ofSeconds(22);

  private final AiApiClient ai;

  public ProfileFinalizer(AiApiClient ai) {
    this.ai = ai;
  }

  record Request(String jobId, String approver) {}

  /** I4 결과 (내부 계약 FinalizeResult). vendor · model은 등록부 · 설비 칸이 된다. */
  public record Finalized(
      String profileId, Integer profileVersion, String s3Key, String vendor, String model) {}

  /** 필요한 칸(profileId · profileVersion · s3Key)이 없으면 502 UPSTREAM_AI_FAILED. */
  public Finalized finalize(String jobId, String approver) {
    var result =
        ai.post("/v1/profiles/finalize", new Request(jobId, approver), TIMEOUT, Finalized.class);
    if (result == null
        || result.profileId() == null
        || result.profileVersion() == null
        || result.s3Key() == null) throw new ApiException(ErrorCode.UPSTREAM_AI_FAILED, "AI 응답 실패");
    return result;
  }
}
