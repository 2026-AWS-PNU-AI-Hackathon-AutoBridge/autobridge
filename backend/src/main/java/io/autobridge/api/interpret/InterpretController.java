package io.autobridge.api.interpret;

import io.autobridge.api.ai.AiApiClient;
import io.autobridge.api.upload.UploadService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * 요청 해석(A2 → I1)과 음성 받아쓰기(A3 → I2). 올린 원본이 있는지 확인한 뒤 ai-api 결과(계약 Interpretation · VoiceResult)를
 * 그대로 준다.
 */
@RestController
@RequestMapping("/v1")
public class InterpretController {
  /** ai-api 한도(20초)보다 조금 길게. */
  static final Duration AI_TIMEOUT = Duration.ofSeconds(22);

  public static final int MAX_REQUEST = 2000;
  private final UploadService uploads;
  private final AiApiClient ai;

  public InterpretController(UploadService uploads, AiApiClient ai) {
    this.uploads = uploads;
    this.ai = ai;
  }

  /** A2 요청 (계약 InterpretRequest). docKey가 없거나 형식이 틀리면 400. */
  public record InterpretRequest(String docKey, @NotNull @Size(max = MAX_REQUEST) String request) {}

  /** A3 요청 (계약 VoiceRequest). */
  public record VoiceRequest(String audioKey) {}

  @PostMapping("/requests/interpret")
  public JsonNode interpret(@Valid @RequestBody InterpretRequest body) {
    uploads.requireUploaded(body.docKey(), false);
    return ai.post("/v1/interpret", body, AI_TIMEOUT);
  }

  @PostMapping("/voice")
  public JsonNode voice(@Valid @RequestBody VoiceRequest body) {
    uploads.requireUploaded(body.audioKey(), true);
    return ai.post("/v1/transcribe", body, AI_TIMEOUT);
  }
}
