package io.autobridge.api.common;

import org.slf4j.MDC;

/**
 * 지금 처리 중인 요청의 ID · 경로. RequestIdFilter가 요청마다 MDC에 넣으므로, 서비스와 바깥 호출(ai-api)은 HttpServletRequest 없이
 * 이 값을 읽는다.
 */
public final class RequestContext {
  public static final String MDC_KEY = "requestId";

  /** 요청 경로 (컨텍스트 경로 포함, 예: /api/v1/jobs) — Problem.instance. */
  public static final String PATH_KEY = "requestPath";

  private RequestContext() {}

  /** 요청 밖(시험 · 배경 작업)이면 null. */
  public static String requestId() {
    return MDC.get(MDC_KEY);
  }

  /** 요청 밖이면 null. */
  public static String path() {
    return MDC.get(PATH_KEY);
  }
}
