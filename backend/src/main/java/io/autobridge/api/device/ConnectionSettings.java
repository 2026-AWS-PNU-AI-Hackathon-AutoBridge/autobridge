package io.autobridge.api.device;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.NotNull;

/**
 * 설비 통신 설정 (작업 · 설비 · 프로파일 · ShadowConfigDesired의 connection).
 *
 * @param baud 계약 integer(format 없음) — int 범위를 넘을 수 있어 Long
 * @param deviceInstance 계약 integer(format 없음) — Long
 */
public record ConnectionSettings(
    Transport transport,
    String host,
    Integer port,
    Integer slaveId,
    Long baud,
    String parity,
    Long deviceInstance,
    Integer pollMs) {

  /**
   * 요청 본문의 connection (계약 JobCreate · DeviceCreate · IdentifyRequest). 계약이 여덟 칸을 모두 필수로 두므로 null을
   * 허용하는 칸도 본문에 있어야 한다(없으면 400). 저장된 값을 읽을 때는 이 검사를 하지 않도록 바깥 record와 나눈다.
   */
  public record Input(
      @JsonProperty(required = true) @NotNull Transport transport,
      @JsonProperty(required = true) String host,
      @JsonProperty(required = true) Integer port,
      @JsonProperty(required = true) Integer slaveId,
      @JsonProperty(required = true) Long baud,
      @JsonProperty(required = true) String parity,
      @JsonProperty(required = true) Long deviceInstance,
      @JsonProperty(required = true) @NotNull Integer pollMs) {
    public ConnectionSettings settings() {
      return new ConnectionSettings(
          transport, host, port, slaveId, baud, parity, deviceInstance, pollMs);
    }
  }
}
