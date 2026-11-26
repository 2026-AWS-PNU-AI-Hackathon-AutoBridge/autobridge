package io.autobridge.api.control;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.autobridge.api.control.ControlTypes.Decision;
import io.autobridge.api.control.ControlTypes.DecisionRequest;
import io.autobridge.api.control.ControlTypes.Status;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestValidation;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import tools.jackson.core.JacksonException;

/** E4 요청 검사(결정 값 · note 길이 · 형식), note는 감사 기록 detail에 남는다. E3 expiresAt 규칙. */
class ControlNoteTest {
  private final ControlServiceTest fixture = new ControlServiceTest();

  @Test
  void decisionRequestIsValidatedBeforeTheService() {
    assertEquals(
        Set.of("note"),
        TestValidation.invalid(new DecisionRequest(Decision.APPROVE, "가".repeat(501))));
    assertEquals(Set.of("decision"), TestValidation.invalid(new DecisionRequest(null, null)));
    assertEquals(Set.of(), TestValidation.invalid(new DecisionRequest(Decision.REJECT, "확인")));
    // 계약 밖 값 · 글자가 아닌 note는 본문을 읽을 때 400
    assertThrows(
        JacksonException.class,
        () -> TestJson.parse("{\"decision\":\"approve\",\"note\":5}", DecisionRequest.class));
    assertThrows(
        JacksonException.class,
        () -> TestJson.parse("{\"decision\":\"apply\"}", DecisionRequest.class));
    assertEquals(
        Decision.EXECUTE,
        TestJson.parse("{\"decision\":\"execute\"}", DecisionRequest.class).decision());
  }

  @Test
  void noteIsKeptInAudit() {
    fixture.meter();
    fixture.repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));
    fixture.repository.add(FakeControlRepository.proposal("cr_2", "dev_1", "2026-11-21T05:31:00Z"));

    ControlServiceTest.code(
        () -> fixture.service.decide("cr_1", new DecisionRequest(Decision.EXECUTE, "급함"), "u"));
    assertEquals("승인 없이 실행 시도 — 급함", fixture.repository.audits("cr_1").getLast().detail());

    fixture.service.decide("cr_1", new DecisionRequest(Decision.APPROVE, "확인함"), "usr_a");
    var approved =
        fixture.repository.audits("cr_1").stream()
            .filter(a -> a.action().equals("approved"))
            .toList();
    assertEquals("확인함", approved.getFirst().detail());

    fixture.service.decide("cr_2", new DecisionRequest(Decision.REJECT, "  "), "usr_b");
    assertNull(fixture.repository.audits("cr_2").getLast().detail());
    assertEquals(List.of("proposed", "rejected"), fixture.repository.actions("cr_2"));
  }

  @Test
  void expiresAtOnlyForPendingWithReadableTime() {
    var pending = FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00.123456Z");
    assertEquals("2026-11-21T06:00:00.123456Z", ControlService.expiresAt(pending));
    var broken = FakeControlRepository.proposal("cr_1", "dev_1", "not-a-time");
    assertNull(ControlService.expiresAt(broken));
    var done =
        FakeControlRepository.with(
            FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"),
            Status.DONE,
            "2026-11-21T05:31:00Z");
    assertNull(ControlService.expiresAt(done));
  }
}
