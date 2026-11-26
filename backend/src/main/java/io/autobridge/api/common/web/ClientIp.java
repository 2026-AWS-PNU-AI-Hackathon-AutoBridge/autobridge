package io.autobridge.api.common.web;

import jakarta.servlet.http.HttpServletRequest;

/** 요청자 IP — EdgeSecretFilter가 정한 값(입구 비밀이 맞을 때만 X-Client-IP), 없으면 remoteAddr. */
public final class ClientIp {
  static final String ATTRIBUTE = "autobridge.clientIp";

  private ClientIp() {}

  public static String of(HttpServletRequest request) {
    return request.getAttribute(ATTRIBUTE) instanceof String ip ? ip : request.getRemoteAddr();
  }
}
