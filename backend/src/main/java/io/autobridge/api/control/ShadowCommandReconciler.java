package io.autobridge.api.control;

import io.autobridge.api.aws.ShadowClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.control.ControlRepository.Changes;
import io.autobridge.api.control.ControlTypes.AuditAction;
import io.autobridge.api.control.ControlTypes.Request;
import io.autobridge.api.control.ControlTypes.Status;
import java.time.Duration;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/**
 * E3 확인 — executing 요청을 command Shadow reported로 done · failed로 바꾼다. {@code status = executing} 조건이
 * 성공한 요청만 감사 기록을 남기므로 E3이 동시에 와도 기록은 한 번이다.
 */
@Component
public class ShadowCommandReconciler {
  private static final Logger log = LoggerFactory.getLogger(ShadowCommandReconciler.class);
  static final Duration TIMEOUT = Duration.ofSeconds(30);
  static final String GATEWAY = "gateway";
  static final String BACKEND = "backend";
  private final ControlRepository repository;
  private final ShadowClient shadows;

  public ShadowCommandReconciler(ControlRepository repository, ShadowClient shadows) {
    this.repository = repository;
    this.shadows = shadows;
  }

  public Request check(Request item) {
    if (item.status() != Status.EXECUTING) return item;
    String requestId = item.requestId();
    JsonNode reported;
    try {
      reported = shadows.get(item.deviceId(), ControlService.SHADOW).reported();
    } catch (ApiException unavailable) {
      log.warn("command Shadow를 읽지 못함 ({}) — 다음 조회에서 다시 확인", requestId, unavailable);
      return item;
    }
    if (reported != null && requestId.equals(reported.path("requestId").asString(null))) {
      boolean written = "written".equals(reported.path("result").asString(null));
      JsonNode readback = reported.get("readback");
      if (readback != null && readback.isNull()) readback = null;
      boolean same = written && readbackMatches(readback);
      var next =
          repository.transition(
              requestId,
              Status.EXECUTING,
              same ? Status.DONE : Status.FAILED,
              Changes.readback(readback));
      if (next == null) return current(item);
      String detail = readback == null ? null : readback.toString();
      if (written) {
        repository.audit(requestId, GATEWAY, AuditAction.WRITTEN, null);
        repository.audit(
            requestId,
            GATEWAY,
            same ? AuditAction.READBACK_OK : AuditAction.READBACK_MISMATCH,
            detail);
      } else repository.audit(requestId, GATEWAY, AuditAction.FAILED, detail);
      return next;
    }
    if (item.updatedAt() == null
        || Instant.parse(item.updatedAt()).plus(TIMEOUT).isAfter(Instant.now())) return item;
    var next = repository.transition(requestId, Status.EXECUTING, Status.FAILED, Changes.NONE);
    if (next == null) return current(item);
    repository.audit(requestId, BACKEND, AuditAction.FAILED, "30초 동안 게이트웨이 응답 없음");
    return next;
  }

  /** 다른 E3이 먼저 바꿨으면 그 결과를 읽어 돌려준다. */
  private Request current(Request item) {
    var latest = repository.get(item.requestId());
    return latest == null ? item : latest;
  }

  /** 지원하는 쓰기는 MAX DEMAND W RESET 하나 — 다시 읽은 최대 수요전력이 0이면 일치. */
  static boolean readbackMatches(JsonNode readback) {
    return readback != null
        && readback.path("maxDemandW").isNumber()
        && readback.get("maxDemandW").doubleValue() == 0;
  }
}
