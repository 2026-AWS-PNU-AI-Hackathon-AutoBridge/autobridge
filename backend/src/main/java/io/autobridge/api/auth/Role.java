package io.autobridge.api.auth;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

/** 사용자 역할 (계약 Me.role). JSON · 세션 토큰에는 소문자 값으로 쓴다. */
public enum Role {
  ADMIN,
  MEMBER;

  @JsonValue
  public String value() {
    return name().toLowerCase(Locale.ROOT);
  }

  /** Spring Security 권한 이름 (ROLE_ADMIN · ROLE_MEMBER). */
  public String authority() {
    return "ROLE_" + name();
  }

  @JsonCreator
  public static Role of(String value) {
    return value == null ? null : valueOf(value.toUpperCase(Locale.ROOT));
  }
}
