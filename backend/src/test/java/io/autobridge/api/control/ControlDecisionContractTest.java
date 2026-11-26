package io.autobridge.api.control;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import io.autobridge.api.Contracts;
import io.autobridge.api.control.ControlTypes.Decision;
import io.autobridge.api.control.ControlTypes.DecisionRequest;
import java.util.List;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

/** E3 expiresAt · deviceName · floor · version, E4 note. */
@Tag("contract")
class ControlDecisionContractTest {
  private final ControlServiceTest fixture = new ControlServiceTest();

  @Test
  void e3ItemsCarryNewFieldsAndE4NoteIsAudited() throws Exception {
    fixture.meter();
    Mockito.when(fixture.devices.bySite("main"))
        .thenReturn(List.of(ControlServiceTest.device("dev_1", "PM-01", "3F")));
    fixture.repository.add(
        FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00.000000Z"));
    fixture.repository.add(
        FakeControlRepository.proposal("cr_2", "dev_1", "2026-11-21T05:31:00.000000Z"));

    var before = fixture.service.list(null, null);
    Contracts.assertResponse("E3", "get", "/v1/control-requests", 200, before);
    var pending = before.items().getLast();
    assertEquals("cr_1", pending.requestId());
    assertEquals("2026-11-21T06:00:00Z", pending.expiresAt());
    assertEquals("PM-01", pending.deviceName());
    assertEquals("3F", pending.floor());
    assertEquals(1, pending.version());

    fixture.service.decide("cr_1", new DecisionRequest(Decision.REJECT, "월 점검 일정과 맞지 않음"), "usr_1");
    var after = fixture.service.list("dev_1", "rejected");
    Contracts.assertResponse("E3", "get", "/v1/control-requests", 200, after);
    var rejected = after.items().getFirst();
    assertNull(rejected.expiresAt());
    assertEquals(2, rejected.version());
    assertEquals("월 점검 일정과 맞지 않음", rejected.audit().getLast().detail());
    assertEquals("rejected", rejected.audit().getLast().action());
  }
}
