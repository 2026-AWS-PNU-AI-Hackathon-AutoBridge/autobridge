package io.autobridge.api.control;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;

import io.autobridge.api.aws.ShadowClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.control.ControlTypes.Request;
import io.autobridge.api.control.ControlTypes.Status;
import io.autobridge.api.support.TestJson;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

class ShadowCommandReconcilerTest {
  final FakeControlRepository repository = new FakeControlRepository();
  final ShadowClient shadows = Mockito.mock(ShadowClient.class);
  final ShadowCommandReconciler reconciler = new ShadowCommandReconciler(repository, shadows);

  Request executing(Instant since) {
    var item = FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z");
    repository.add(FakeControlRepository.with(item, Status.EXECUTING, since.toString()));
    return repository.get("cr_1");
  }

  void reported(String requestId, String result, int maxDemandW) {
    Mockito.when(shadows.get("dev_1", "command"))
        .thenReturn(ControlServiceTest.reported(requestId, result, maxDemandW));
  }

  @Test
  void readbackMismatchFailsWithReadbackKept() {
    var item = executing(Instant.now());
    reported("cr_1", "written", 1520);

    var next = reconciler.check(item);

    assertEquals(Status.FAILED, next.status());
    assertEquals(TestJson.tree("{'maxDemandW': 1520}"), next.readback());
    assertEquals(List.of("proposed", "written", "readback_mismatch"), repository.actions("cr_1"));
    assertEquals("{\"maxDemandW\":1520}", repository.audits("cr_1").getLast().detail());
  }

  @Test
  void gatewayFailureIsFailed() {
    reported("cr_1", "failed", -1);
    assertEquals(Status.FAILED, reconciler.check(executing(Instant.now())).status());
    assertEquals(List.of("proposed", "failed"), repository.actions("cr_1"));
  }

  @Test
  void waitsForOwnResultThenTimesOutAfter30Seconds() {
    reported("cr_old", "written", 0);
    var fresh = executing(Instant.now().minusSeconds(10));
    assertSame(fresh, reconciler.check(fresh));
    assertEquals(List.of("proposed"), repository.actions("cr_1"));

    var stale = executing(Instant.now().minusSeconds(31));
    assertEquals(Status.FAILED, reconciler.check(stale).status());
    assertEquals(List.of("proposed", "proposed", "failed"), repository.actions("cr_1"));
  }

  @Test
  void onlyTheWinningCheckWritesAudit() {
    var item = executing(Instant.now());
    reported("cr_1", "written", 0);

    assertEquals(Status.DONE, reconciler.check(item).status());
    // 같은 executing 사본으로 두 번째 확인 — 이미 바뀐 결과를 읽어 준다
    assertEquals(Status.DONE, reconciler.check(item).status());
    assertEquals(List.of("proposed", "written", "readback_ok"), repository.actions("cr_1"));
  }

  @Test
  void unreadableShadowLeavesRequestUnchanged() {
    Mockito.when(shadows.get("dev_1", "command"))
        .thenThrow(new ApiException(ErrorCode.INTERNAL, "down"));
    var item = executing(Instant.now().minusSeconds(60));
    assertSame(item, reconciler.check(item));
  }

  @Test
  void otherStatusesAreNotChecked() {
    var item = FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z");
    assertSame(item, reconciler.check(item));
    Mockito.verifyNoInteractions(shadows);
  }
}
