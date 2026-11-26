package io.autobridge.api.control;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.autobridge.api.Contracts;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.Problem;
import io.autobridge.api.control.ControlTypes.Blocked;
import io.autobridge.api.control.ControlTypes.CommandDesired;
import java.util.List;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;

/** E3 · E4 응답(과 E4가 쓰는 command Shadow desired)을 계약 스키마로 검사한다. */
@Tag("contract")
class AgentControlContractTest {
  private final ControlServiceTest fixture = new ControlServiceTest();

  @Test
  void e3ListAndE4DecisionsMatchContract() throws Exception {
    var service = fixture.service;
    fixture.meter();
    Mockito.when(fixture.devices.bySite("main"))
        .thenReturn(List.of(ControlServiceTest.device("dev_1", "PM-01", "1F")));
    fixture.repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));
    fixture.repository.add(FakeControlRepository.proposal("cr_2", "dev_1", "2026-11-21T05:31:00Z"));
    fixture.repository.blocked.add(
        new Blocked("Wh RESET", "누적 전력량을 지우는 위험 명령", "2026-11-21T05:29:50.000000Z"));
    String path = "/v1/control-requests/{requestId}/decision";
    var denied =
        assertThrows(
            ApiException.class, () -> service.decide("cr_1", ControlServiceTest.EXECUTE, "u"));
    var problem =
        Problem.of(denied.errorCode(), "denied", "/api/v1/control-requests/cr_1/decision", "req_1");
    Contracts.assertResponse("E4", "post", path, 403, problem);
    Contracts.assertResponse(
        "E4", "post", path, 200, service.decide("cr_1", ControlServiceTest.APPROVE, "u"));
    Contracts.assertResponse(
        "E4", "post", path, 200, service.decide("cr_2", ControlServiceTest.REJECT, "u"));

    var desired = ArgumentCaptor.forClass(Object.class);
    Mockito.verify(fixture.shadows)
        .updateDesired(Mockito.eq("dev_1"), Mockito.eq("command"), desired.capture());
    assertEquals(CommandDesired.class, desired.getValue().getClass());
    Contracts.assertMessage("CommandDesired", desired.getValue());

    var list = service.list(null, null);
    Contracts.assertResponse("E3", "get", "/v1/control-requests", 200, list);
    assertEquals(2, list.items().size());
  }
}
