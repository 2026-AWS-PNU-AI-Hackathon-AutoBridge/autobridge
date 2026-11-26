package io.autobridge.api.device;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.util.Locale;

/** 가상 미터 조작(C4) · 상태(C7)의 타입 (계약 TwinUpdate · TwinState, 메시지 ShadowTwinDesired). */
public final class Twin {
  private Twin() {}

  public static final int MAX_BITS = 0xFFFF;
  public static final int MAX_RAMP_MS = 600_000;

  /** 가상 미터 통신 상태. NORMAL = 정상. */
  public enum Comm {
    NORMAL,
    NO_RESPONSE,
    NO_DATA;

    @JsonValue
    public String value() {
      return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static Comm of(String value) {
      for (var comm : values()) if (comm.value().equals(value)) return comm;
      throw new IllegalArgumentException("comm must be normal, no_response or no_data");
    }

    /** 계약 값이면 그 값, 아니면 null. */
    static Comm orNull(String value) {
      for (var comm : values()) if (comm.value().equals(value)) return comm;
      return null;
    }
  }

  /** 30527번 상태 칸의 경보 비트 (ai twin/meter_model.ALARM_BITS와 같음): pf 3 · freq 4 · thd 6. */
  public record Alarms(boolean pf, boolean freq, boolean thd) {
    static final int PF = 3;
    static final int FREQ = 4;
    static final int THD = 6;

    public static Alarms of(int bits) {
      return new Alarms(bit(bits, PF), bit(bits, FREQ), bit(bits, THD));
    }

    public int bits() {
      return (pf ? 1 << PF : 0) | (freq ? 1 << FREQ : 0) | (thd ? 1 << THD : 0);
    }

    private static boolean bit(int bits, int index) {
      return (bits >> index & 1) == 1;
    }
  }

  /** C4 요청 — 칸이 없으면 null과 같다. */
  public record Update(
      Double volt,
      @Min(0) @Max(MAX_BITS) Integer alarmBits,
      @Min(0) @Max(MAX_RAMP_MS) Integer rampMs,
      Boolean reset,
      Comm comm) {}

  /** twin Shadow desired (ShadowTwinDesired) — IoT가 desired를 합쳐 저장하므로 다섯 칸을 늘 모두 쓴다. */
  public record Desired(double volt, Alarms alarms, Integer alarmBits, Integer rampMs, Comm comm) {}

  /** 지금 값 (twin reported, 없으면 telemetry). 경보는 alarmBits가 있으면 그 비트로, 없으면 alarms로. */
  public record Reported(
      Number volt,
      Alarms alarms,
      Integer alarmBits,
      Number baseVolt,
      String appliedAt,
      String comm) {}

  /** C4 · C7 응답. */
  public record State(Desired desired, Reported reported) {}
}
