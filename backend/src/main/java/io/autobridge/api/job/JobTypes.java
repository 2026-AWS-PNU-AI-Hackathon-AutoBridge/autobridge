package io.autobridge.api.job;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonValue;
import io.autobridge.api.device.ConnectionSettings;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;

/** 작업(A4~A7)의 값 · 저장 항목 · 요청 타입. 응답 모양은 {@link JobViews}. */
public final class JobTypes {
  private JobTypes() {}

  /** 작업 상태 (계약 Job.status). backend는 queued · approved · failed(시작 실패)만 쓰고 나머지는 AI 파이프라인이 쓴다. */
  public enum Status {
    QUEUED,
    RUNNING,
    REPAIRING,
    REVIEW,
    APPROVED,
    DONE,
    FAILED,
    NEEDS_HUMAN;

    @JsonValue
    public String value() {
      return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static Status of(String value) {
      for (var status : values()) if (status.value().equals(value)) return status;
      throw new IllegalArgumentException("Unknown job status: " + value);
    }
  }

  /** 작업 종류 (계약 Job.type). */
  public enum Type {
    INTEGRATION,
    FAULT_TEST,
    CHAT,
    DIAGNOSIS;

    @JsonValue
    public String value() {
      return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static Type of(String value) {
      for (var type : values()) if (type.value().equals(value)) return type;
      throw new IllegalArgumentException("Unknown job type: " + value);
    }
  }

  /** 원본 문서 종류 (계약 Job.doc.docType). backend는 확장자로 정하고, 스캔 PDF 판정은 AI Inspect가 한다. */
  public enum DocType {
    TEXT_PDF,
    SCANNED_PDF,
    EXCEL,
    BACNET_LIST,
    UNKNOWN;

    @JsonValue
    public String value() {
      return name().toLowerCase(Locale.ROOT);
    }

    static DocType forExtension(String extension) {
      return switch (extension) {
        case "pdf" -> TEXT_PDF;
        case "xlsx" -> EXCEL;
        case "csv" -> BACNET_LIST;
        default -> UNKNOWN;
      };
    }
  }

  /** 작업의 설비 (계약 JobCreate.device · Job.device). deviceId는 B3 승인 때 정해진다. */
  public record Device(
      @NotNull String name,
      // 승인 · 연결된 설비의 사이트가 된다 (autobridge_devices GSI bySite 키) — 빈 값 금지
      @NotBlank String site,
      @NotNull String floor,
      String deviceId,
      @Size(max = 100) String vendor,
      @Size(max = 100) String model) {
    /** 설비 목록 · 대화 작업용 요약 (vendor · model 없음). */
    public static Device summary(String name, String site, String floor, String deviceId) {
      return new Device(name, site, floor, deviceId, null, null);
    }
  }

  /** 원본 문서 (계약 Job.doc). */
  public record Doc(String docKey, String fileName, DocType docType) {}

  /** A4 요청 (계약 JobCreate). answers는 A2 질문 답(모양은 AI가 정함)이라 그대로 저장한다. */
  public record Create(
      @NotNull String docKey,
      @NotBlank @Size(max = MAX_REQUEST) String request,
      List<String> wanted,
      String targetBms,
      @NotNull @Valid Device device,
      @NotNull @Valid ConnectionSettings.Input connection,
      JsonNode answers,
      String mode,
      String source) {}

  public static final int MAX_REQUEST = 2000;

  /** 대화 · 진단 · 고장 시험 작업의 시작 progress (숫자 0, 단계 수가 정해지지 않은 작업). */
  public static final JsonNode NO_PROGRESS = JsonNodeFactory.instance.numberNode(0);

  /** 대화 · 진단 · 고장 시험 작업의 시작 step. */
  public static final String QUEUED_STEP = "queued";

  /** 현장 확인 체크리스트 한 줄 (계약 ApproveRequest.siteChecks · Job.siteChecks). */
  public record SiteCheck(@NotBlank String id, @NotNull String label, @NotNull Boolean checked) {}

  /** 고장 시험 작업이 주입할 고장 (C5). */
  public record Fault(String type) {}

  /**
   * 새 작업 항목 (autobridge_jobs에 처음 쓰는 칸). 진행 칸(step · progress · result …)은 AI 파이프라인이 채운다. 빈 칸(null)은
   * 쓰지 않는다.
   */
  @JsonInclude(JsonInclude.Include.NON_NULL)
  public record NewJob(
      String jobId,
      String site,
      Type type,
      Status status,
      String step,
      JsonNode progress,
      Doc doc,
      String request,
      Device device,
      List<String> wanted,
      String targetBms,
      JsonNode answers,
      String mode,
      String source,
      ConnectionSettings connection,
      String contextJobId,
      String deviceId,
      Fault fault,
      String draftKey,
      String createdAt,
      String updatedAt) {

    /**
     * 대화 · 진단 · 고장 시험 작업 (step queued · progress 0으로 시작). 빈 값(null)인 칸은 저장하지 않는다.
     *
     * @param device 작업 설비 요약 (진단 · 고장 시험)
     * @param contextJobId 대화가 가리키는 작업 (대화)
     * @param deviceId 대상 설비 (대화 · 진단 · 고장 시험)
     */
    public static NewJob task(
        String jobId,
        String site,
        Type type,
        String request,
        Device device,
        String contextJobId,
        String deviceId,
        Fault fault,
        String draftKey) {
      String now = Instant.now().toString();
      return new NewJob(
          jobId,
          site,
          type,
          Status.QUEUED,
          QUEUED_STEP,
          NO_PROGRESS,
          null,
          request,
          device,
          null,
          null,
          null,
          null,
          null,
          null,
          contextJobId,
          deviceId,
          fault,
          draftKey,
          now,
          now);
    }
  }

  /**
   * autobridge_jobs 항목 (읽기). AI 파이프라인이 쓰는 칸(progress · result · error · tokens · repair · conflicts
   * · logs)은 모양을 AI가 정하므로 트리로 읽는다.
   */
  public record Job(
      String jobId,
      String site,
      Type type,
      Status status,
      String step,
      JsonNode progress,
      JsonNode device,
      JsonNode doc,
      String mode,
      String source,
      ConnectionSettings connection,
      String executionId,
      String createdAt,
      String updatedAt,
      JsonNode result,
      JsonNode error,
      Boolean fromCache,
      Number elapsedS,
      JsonNode tokens,
      Number costUsd,
      JsonNode repair,
      Integer reviewLeft,
      JsonNode conflicts,
      JsonNode logs,
      List<SiteCheck> siteChecks) {

    /** 작업의 설비 칸 (없거나 객체가 아니면 null). */
    public Device deviceOrNull() {
      if (device == null || !device.isObject()) return null;
      return new Device(
          text(device, "name"),
          text(device, "site"),
          text(device, "floor"),
          text(device, "deviceId"),
          text(device, "vendor"),
          text(device, "model"));
    }

    /** 원본 문서 키 (없으면 null). */
    public String docKey() {
      return doc != null ? text(doc, "docKey") : null;
    }

    private static String text(JsonNode node, String key) {
      var value = node.get(key);
      return value != null && value.isString() ? value.stringValue() : null;
    }
  }

  /** A5 logs 한 줄 (autobridge_job_logs). */
  public record LogLine(String ts, String step, String level, String message) {}

  /** A4 · C5 · E1 · E6 응답 (계약 Accepted). */
  public record Accepted(String jobId, Status status) {
    public static Accepted queued(String jobId) {
      return new Accepted(jobId, Status.QUEUED);
    }

    /** 작업 상태를 볼 주소 (Location 헤더). */
    public String location() {
      return "/api/v1/jobs/" + jobId;
    }
  }
}
