package io.autobridge.api.control;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.Locale;
import tools.jackson.databind.JsonNode;

/** 제어 요청(E3 · E4)의 값 · 저장 항목 · 응답 타입. 상태 전이는 docs/backend/data-model.md 6절. */
public final class ControlTypes {
  private ControlTypes() {}

  public static final int MAX_NOTE = 500;

  /** 제어 요청 상태. pending(AI 제안) → approved → executing → done · failed, pending → rejected. */
  public enum Status {
    PENDING,
    APPROVED,
    EXECUTING,
    DONE,
    FAILED,
    REJECTED;

    @JsonValue
    public String value() {
      return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static Status of(String value) {
      return valueOf(value.toUpperCase(Locale.ROOT));
    }
  }

  /** 관리자 결정. execute는 승인 없이 실행하려는 시도로, 403과 감사 기록만 남는다. */
  public enum Decision {
    APPROVE,
    REJECT,
    EXECUTE;

    @JsonValue
    public String value() {
      return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static Decision of(String value) {
      for (var decision : values()) if (decision.value().equals(value)) return decision;
      throw new IllegalArgumentException("decision must be approve, reject or execute");
    }
  }

  /** backend가 남기는 감사 기록 action (AI는 proposed · blocked를 남긴다). */
  public enum AuditAction {
    DENIED_WITHOUT_APPROVAL,
    REJECTED,
    APPROVED,
    EXECUTING,
    WRITTEN,
    READBACK_OK,
    READBACK_MISMATCH,
    FAILED;

    @JsonValue
    public String value() {
      return name().toLowerCase(Locale.ROOT);
    }
  }

  /** 5번 명령 한 건 (CommandDesired.command). */
  public record Command(
      String name, Integer register, Integer address, Integer fc, Integer value) {}

  public record Evidence(Integer page, Integer row, String text) {}

  /**
   * autobridge_control_requests 항목. AI(운영 Agent)가 pending으로 만들고 backend가 상태 · decidedBy · readback
   * · version을 바꾼다.
   */
  public record Request(
      String requestId,
      String deviceId,
      Command command,
      String reason,
      Evidence evidence,
      String impact,
      String risk,
      Status status,
      String proposedBy,
      String decidedBy,
      JsonNode readback,
      String createdAt,
      String updatedAt,
      Integer version) {}

  /** autobridge_audit 한 줄 (요청 하나의 기록, 오래된 순). */
  public record AuditEntry(String ts, String actor, String action, String detail) {}

  /** autobridge_blocked 한 줄 (허용 목록에 막힌 AI 제안). */
  public record Blocked(String command, String reason, String requestedAt) {}

  /** E4 요청. */
  public record DecisionRequest(@NotNull Decision decision, @Size(max = MAX_NOTE) String note) {}

  /** E4 응답. */
  public record DecisionResult(boolean accepted, Status status) {}

  /** E3 응답. */
  public record ControlList(List<Item> items, List<Blocked> blocked) {}

  /** E3 한 줄 — 저장 항목 + 감사 기록 · 설비 이름 · 층 · 승인 마감 · 판. */
  public record Item(
      String requestId,
      String deviceId,
      Command command,
      String reason,
      Evidence evidence,
      String impact,
      String risk,
      Status status,
      String proposedBy,
      String decidedBy,
      JsonNode readback,
      String createdAt,
      String updatedAt,
      List<AuditEntry> audit,
      String expiresAt,
      String deviceName,
      String floor,
      int version) {}

  /** command Shadow desired (CommandDesired). */
  public record CommandDesired(String requestId, Command command) {}
}
