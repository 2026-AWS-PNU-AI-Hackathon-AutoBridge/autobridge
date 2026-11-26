package io.autobridge.api.device;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

/** 설비 연결 방식 (계약 connection.transport). */
public enum Transport {
  MODBUS_TCP,
  MODBUS_RTU,
  BACNET_IP;

  @JsonValue
  public String value() {
    return name().toLowerCase(Locale.ROOT);
  }

  /** 계약 값이 아니면 IllegalArgumentException (요청 본문이면 400). */
  @JsonCreator
  public static Transport of(String value) {
    for (var transport : values()) if (transport.value().equals(value)) return transport;
    throw new IllegalArgumentException("Unknown transport: " + value);
  }
}
