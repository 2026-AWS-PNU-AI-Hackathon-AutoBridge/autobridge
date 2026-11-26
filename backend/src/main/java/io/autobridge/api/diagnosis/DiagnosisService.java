package io.autobridge.api.diagnosis;

import io.autobridge.api.chat.ChatService;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.Ids;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.device.DeviceRepository;
import io.autobridge.api.job.JobTypes;
import io.autobridge.api.job.JobTypes.Accepted;
import io.autobridge.api.job.JobTypes.NewJob;
import io.autobridge.api.job.JobTypes.Type;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;

/** 진단 리포트(E2) · 새 진단 시작(E6). */
@Service
public class DiagnosisService {
  public static final int MAX_PROMPT = 500;
  static final Duration URL_TTL = Duration.ofMinutes(10);
  static final String DEFAULT_REQUEST = "새 진단";
  static final String SCREEN = "diagnosis";
  static final String MODE = "diagnosis";
  private final DeviceRepository devices;
  private final DiagnosisRepository repository;
  private final ChatService chat;
  private final S3Presigner presigner;
  private final String bucket;
  private final String site;

  public DiagnosisService(
      DeviceRepository devices,
      DiagnosisRepository repository,
      ChatService chat,
      S3Presigner presigner,
      AutobridgeProperties properties) {
    this.devices = devices;
    this.repository = repository;
    this.chat = chat;
    this.presigner = presigner;
    this.bucket = properties.bucket();
    this.site = properties.site();
  }

  /** E6 요청 — 운영 Agent에게 덧붙일 말 (없으면 기본 진단). */
  public record DiagnosisRequest(@Size(max = MAX_PROMPT) String prompt) {
    public static final DiagnosisRequest EMPTY = new DiagnosisRequest(null);
  }

  /** E2 응답 (계약 Diagnosis). */
  public record Diagnosis(
      String deviceId,
      String createdAt,
      JsonNode alarms,
      String finding,
      String chartUrl,
      JsonNode evidence,
      String suggestedRequestId,
      JsonNode causes,
      List<Recommendation> recommendations) {}

  /** 권고 한 줄. 빠진 글자 칸은 빈 글, controlRequestId는 null. */
  public record Recommendation(String action, String reason, String controlRequestId) {}

  /** E2 — 설비의 최근 진단. 설비 · 진단이 없으면 404. 그래프 주소는 10분. */
  public Diagnosis latest(String deviceId) {
    devices.get(deviceId);
    var report = repository.latest(deviceId);
    if (report == null) throw ApiException.notFound("Diagnosis not found");
    String chartUrl = null;
    if (report.chartKey() != null && !report.chartKey().isBlank())
      chartUrl =
          presigner
              .presignGetObject(
                  GetObjectPresignRequest.builder()
                      .signatureDuration(URL_TTL)
                      .getObjectRequest(
                          GetObjectRequest.builder().bucket(bucket).key(report.chartKey()).build())
                      .build())
              .url()
              .toString();
    return new Diagnosis(
        report.deviceId(),
        report.createdAt(),
        report.alarms(),
        report.finding(),
        chartUrl,
        report.evidence(),
        report.suggestedRequestId(),
        report.causes() != null && report.causes().isArray()
            ? report.causes()
            : JsonNodeFactory.instance.arrayNode(),
        recommendations(report.recommendations()));
  }

  private static List<Recommendation> recommendations(JsonNode items) {
    var result = new ArrayList<Recommendation>();
    if (items == null || !items.isArray()) return result;
    for (var item : items.values())
      result.add(
          new Recommendation(
              item.path("action").isString() ? item.get("action").stringValue() : "",
              item.path("reason").isString() ? item.get("reason").stringValue() : "",
              item.path("controlRequestId").isString()
                  ? item.get("controlRequestId").stringValue()
                  : null));
    return result;
  }

  /**
   * E6 — 새 진단 작업(type=diagnosis). I3에 mode=diagnosis로 넘기면 AI가 운영 Agent 진단(안 되면 코드 진단)을 남기고, 끝나면 E2가
   * 그 리포트를 준다.
   */
  public Accepted start(String deviceId, DiagnosisRequest body) {
    var device = devices.get(deviceId);
    String prompt = body.prompt() == null ? "" : body.prompt().strip();
    String jobId = Ids.next("job_");
    var job =
        NewJob.task(
            jobId,
            site,
            Type.DIAGNOSIS,
            prompt.isEmpty() ? DEFAULT_REQUEST : prompt,
            JobTypes.Device.summary(device.name(), device.site(), device.floor(), deviceId),
            null,
            deviceId,
            null,
            null);
    var task = new ChatService.Task(jobId, prompt, null, deviceId, SCREEN, MODE);
    return chat.send(job, task, "Diagnosis could not start");
  }
}
