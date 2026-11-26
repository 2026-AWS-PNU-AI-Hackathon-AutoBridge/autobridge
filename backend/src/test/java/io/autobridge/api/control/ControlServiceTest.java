package io.autobridge.api.control;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.autobridge.api.aws.ShadowClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.control.ControlRepository.Changes;
import io.autobridge.api.control.ControlTypes.Command;
import io.autobridge.api.control.ControlTypes.CommandDesired;
import io.autobridge.api.control.ControlTypes.Decision;
import io.autobridge.api.control.ControlTypes.DecisionRequest;
import io.autobridge.api.control.ControlTypes.DecisionResult;
import io.autobridge.api.control.ControlTypes.Status;
import io.autobridge.api.device.Device;
import io.autobridge.api.device.DeviceRepository;
import io.autobridge.api.device.Telemetry;
import io.autobridge.api.profile.ProfileDoc;
import io.autobridge.api.profile.ProfileStore;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import tools.jackson.databind.JsonNode;

class ControlServiceTest {
  static final ShadowClient.State EMPTY = new ShadowClient.State(null, null);
  static final DecisionRequest APPROVE = new DecisionRequest(Decision.APPROVE, null);
  static final DecisionRequest REJECT = new DecisionRequest(Decision.REJECT, null);
  static final DecisionRequest EXECUTE = new DecisionRequest(Decision.EXECUTE, null);

  final FakeControlRepository repository = new FakeControlRepository();
  final DeviceRepository devices = Mockito.mock(DeviceRepository.class);
  final ShadowClient shadows = Mockito.mock(ShadowClient.class);
  final ProfileStore profiles = Mockito.mock(ProfileStore.class);
  final ControlService service = service(TestProps.meters("dev_1", "dev_meter2"));

  ControlServiceTest() {
    Mockito.when(shadows.get(Mockito.any(), Mockito.any())).thenReturn(EMPTY);
  }

  ControlService service(AutobridgeProperties properties) {
    return new ControlService(
        repository,
        new ShadowCommandReconciler(repository, shadows),
        devices,
        shadows,
        profiles,
        properties);
  }

  static Device device(String deviceId, String name, String floor) {
    return Device.registered(
        deviceId, name, "main", floor, "LS", "GIMAC", "modbus_tcp", "p_1", 1, false);
  }

  static Telemetry seen(long tsMs) {
    return new Telemetry("dev_1", null, tsMs, 220, null, null, null, null, null, null, "ok", 1);
  }

  /** 가상 미터 dev_1: 확정 프로파일 p_1 v1 · lastSeenMs에 들어온 telemetry. */
  void meter(long lastSeenMs, List<ProfileDoc.Point> points) {
    var device = device("dev_1", "PM-01", "1F");
    Mockito.when(devices.get("dev_1")).thenReturn(device);
    Mockito.when(devices.find("dev_1")).thenReturn(Optional.of(device));
    Mockito.when(devices.latestTelemetryOrNull("dev_1")).thenReturn(seen(lastSeenMs));
    Mockito.when(profiles.read("p_1", 1))
        .thenReturn(Optional.of(AllowListTest.profile(points.toArray(ProfileDoc.Point[]::new))));
  }

  void meter() {
    meter(
        System.currentTimeMillis(),
        List.of(
            AllowListTest.point("max_demand_w_reset", "MAX DEMAND W RESET", "write", 1100),
            AllowListTest.point("wh_reset", "Wh RESET", "write", 0)));
  }

  static String code(Runnable call) {
    return assertThrows(ApiException.class, call::run).code();
  }

  static ShadowClient.State reported(String requestId, String result, int maxDemandW) {
    return new ShadowClient.State(
        null,
        TestJson.tree(
            "{'requestId': '%s', 'result': '%s', 'readback': {'maxDemandW': %d}, 'at': '2026-11-21T05:31:02Z'}"
                .formatted(requestId, result, maxDemandW)));
  }

  @Test
  void executeWithoutApprovalIs403AndAuditedWithoutStateChange() {
    repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));

    var error = assertThrows(ApiException.class, () -> service.decide("cr_1", EXECUTE, "usr_1"));

    assertEquals(403, error.status().value());
    assertEquals("NOT_APPROVED", error.code());
    assertEquals(Status.PENDING, repository.get("cr_1").status());
    assertEquals(List.of("proposed", "denied_without_approval"), repository.actions("cr_1"));
    assertEquals("usr_1", repository.audits("cr_1").get(1).actor());
    Mockito.verify(shadows, Mockito.never())
        .updateDesired(Mockito.any(), Mockito.any(), Mockito.any());
  }

  @Test
  void wildcardMeterDevicesAllowsLocalApproval() {
    meter();
    repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));
    var local = service(TestProps.meters("*"));

    assertEquals(
        new DecisionResult(true, Status.EXECUTING), local.decide("cr_1", APPROVE, "usr_1"));
  }

  @Test
  void approveRechecksAllowListWritesCommandShadowAndExecutes() {
    meter();
    repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));

    var result = service.decide("cr_1", APPROVE, "usr_1");

    assertEquals(new DecisionResult(true, Status.EXECUTING), result);
    assertEquals("{\"accepted\":true,\"status\":\"executing\"}", TestJson.write(result));
    var stored = repository.get("cr_1");
    assertEquals(Status.EXECUTING, stored.status());
    assertEquals("usr_1", stored.decidedBy());
    assertEquals(List.of("proposed", "approved", "executing"), repository.actions("cr_1"));
    var command = new Command("MAX DEMAND W RESET", 1101, 1100, 5, 65280);
    Mockito.verify(shadows).updateDesired("dev_1", "command", new CommandDesired("cr_1", command));
    assertEquals(
        TestJson.tree(
            "{'requestId': 'cr_1', 'command': {'name': 'MAX DEMAND W RESET', 'register': 1101,"
                + " 'address': 1100, 'fc': 5, 'value': 65280}}"),
        TestJson.tree(new CommandDesired("cr_1", command)));
  }

  @Test
  void commandOutsideAllowListStaysPending() {
    meter(
        System.currentTimeMillis(),
        List.of(AllowListTest.point("wh_reset", "Wh RESET", "write", 0)));
    repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));

    assertEquals("COMMAND_NOT_ALLOWED", code(() -> service.decide("cr_1", APPROVE, "u")));
    assertEquals(Status.PENDING, repository.get("cr_1").status());
    assertEquals(List.of("proposed"), repository.actions("cr_1"));
    Mockito.verify(shadows, Mockito.never())
        .updateDesired(Mockito.any(), Mockito.any(), Mockito.any());
  }

  @Test
  void missingProfileIsNotAllowed() {
    meter();
    Mockito.when(profiles.read("p_1", 1)).thenReturn(Optional.empty());
    repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));

    assertEquals("COMMAND_NOT_ALLOWED", code(() -> service.decide("cr_1", APPROVE, "u")));
  }

  @Test
  void realDeviceIsNotWritten() {
    meter();
    repository.add(FakeControlRepository.proposal("cr_1", "dev_real", "2026-11-21T05:30:00Z"));

    assertEquals("COMMAND_NOT_ALLOWED", code(() -> service.decide("cr_1", APPROVE, "u")));
    assertEquals(Status.PENDING, repository.get("cr_1").status());
    Mockito.verifyNoInteractions(devices);
  }

  /** 서로 다른 멱등 키의 승인이 동시에 와도(approved 재개 포함) 명령은 한 번만 쓴다. */
  @Test
  void concurrentApprovalsWriteCommandOnce() throws Exception {
    meter();
    repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));
    var stuck = FakeControlRepository.proposal("cr_2", "dev_1", "2026-11-21T05:30:00Z");
    repository.requests.put(
        "cr_2",
        FakeControlRepository.with(
            stuck, Status.APPROVED, Instant.now().minusSeconds(60).toString()));
    Mockito.when(shadows.updateDesired(Mockito.any(), Mockito.any(), Mockito.any()))
        .thenReturn(EMPTY);
    var pool = Executors.newFixedThreadPool(4);
    var tasks = new ArrayList<Callable<String>>();
    // 네 요청이 함께 출발 — 결과(한 번만 씀)는 순서와 상관없이 같아야 한다
    var start = new CyclicBarrier(4);
    for (String id : List.of("cr_1", "cr_1", "cr_2", "cr_2"))
      tasks.add(() -> {
        start.await();
        try {
          return service.decide(id, APPROVE, "u").status().value();
        } catch (ApiException error) {
          return error.code();
        }
      });
    var results = new ArrayList<String>();
    for (var done : pool.invokeAll(tasks)) results.add(done.get());
    pool.shutdown();

    for (int i : new int[] {0, 2}) {
      assertEquals(
          List.of("CONFLICT", "executing"), results.subList(i, i + 2).stream().sorted().toList());
      String id = i == 0 ? "cr_1" : "cr_2";
      Mockito.verify(shadows, Mockito.times(1))
          .updateDesired(
              Mockito.eq("dev_1"),
              Mockito.eq("command"),
              Mockito.argThat(desired ->
                  desired instanceof CommandDesired command && id.equals(command.requestId())));
      assertEquals(Status.EXECUTING, repository.get(id).status());
    }
  }

  /** 같은 설비의 서로 다른 요청을 동시에 승인해도 앞 명령이 끝날 때까지 desired를 덮어쓰지 않는다. */
  @Test
  void secondCommandForSameDeviceWaitsForFirst() throws Exception {
    meter();
    repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));
    repository.add(FakeControlRepository.proposal("cr_2", "dev_1", "2026-11-21T05:31:00Z"));
    var desired = new AtomicReference<JsonNode>();
    Mockito.doAnswer(
            call -> {
              Object written = call.getArgument(2);
              desired.set(TestJson.tree(written));
              return EMPTY;
            })
        .when(shadows)
        .updateDesired(Mockito.any(), Mockito.any(), Mockito.any());
    Mockito.when(shadows.get("dev_1", "command"))
        .thenAnswer(call -> new ShadowClient.State(desired.get(), null));
    var pool = Executors.newFixedThreadPool(2);
    var tasks = new ArrayList<Callable<String>>();
    var start = new CyclicBarrier(2);
    for (String id : List.of("cr_1", "cr_2"))
      tasks.add(() -> {
        start.await();
        try {
          return service.decide(id, APPROVE, "u").status().value();
        } catch (ApiException error) {
          return error.code();
        }
      });
    var results = new ArrayList<String>();
    for (var done : pool.invokeAll(tasks)) results.add(done.get());
    pool.shutdown();

    assertEquals(List.of("CONFLICT", "executing"), results.stream().sorted().toList());
    String first = desired.get().path("requestId").asString();
    String second = first.equals("cr_1") ? "cr_2" : "cr_1";
    assertEquals(Status.EXECUTING, repository.get(first).status());
    assertEquals(Status.PENDING, repository.get(second).status());
    // 결과가 와도 E3이 저장하기 전에는 막음
    Mockito.when(shadows.get("dev_1", "command"))
        .thenAnswer(call ->
            new ShadowClient.State(desired.get(), TestJson.tree("{'requestId': '" + first + "'}")));
    assertEquals("CONFLICT", code(() -> service.decide(second, APPROVE, "u")));
    // 앞 명령이 끝나면 다음 승인 가능
    repository.transition(first, Status.EXECUTING, Status.DONE, Changes.NONE);
    assertEquals(Status.EXECUTING, service.decide(second, APPROVE, "u").status());
  }

  @Test
  void offlineDeviceIsRejectedBeforeApproval() {
    meter(System.currentTimeMillis() - 16_000, List.of());
    repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));

    assertEquals("DEVICE_OFFLINE", code(() -> service.decide("cr_1", APPROVE, "u")));
    assertEquals(Status.PENDING, repository.get("cr_1").status());
  }

  @Test
  void rejectIsAuditedAndFinal() {
    repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));

    assertEquals(Status.REJECTED, service.decide("cr_1", REJECT, "usr_1").status());
    assertEquals(List.of("proposed", "rejected"), repository.actions("cr_1"));
    assertEquals("CONFLICT", code(() -> service.decide("cr_1", APPROVE, "u")));
    assertEquals("CONFLICT", code(() -> service.decide("cr_1", EXECUTE, "u")));
    assertEquals(List.of("proposed", "rejected"), repository.actions("cr_1"));
  }

  @Test
  void unknownRequestIsNotFound() {
    assertEquals("NOT_FOUND", code(() -> service.decide("cr_x", APPROVE, "u")));
  }

  /** 완료 기준: 무단 시도 403 → 승인 → E3이 Shadow reported를 확인해 done · readback 기록. */
  @Test
  void deniedAttemptThenApprovalEndsWithReadbackOnE3() {
    meter();
    repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));
    assertEquals("NOT_APPROVED", code(() -> service.decide("cr_1", EXECUTE, "usr_1")));
    service.decide("cr_1", APPROVE, "usr_1");
    Mockito.when(shadows.get("dev_1", "command")).thenReturn(reported("cr_1", "written", 0));

    var item = service.list("dev_1", null).items().getFirst();

    assertEquals(Status.DONE, item.status());
    assertEquals(TestJson.tree("{'maxDemandW': 0}"), item.readback());
    assertEquals(TestJson.tree("{'maxDemandW': 0}"), repository.get("cr_1").readback());
    assertEquals(
        List.of(
            "proposed",
            "denied_without_approval",
            "approved",
            "executing",
            "written",
            "readback_ok"),
        item.audit().stream().map(ControlTypes.AuditEntry::action).toList());
  }

  @Test
  void statusFilterAppliesAfterShadowCheck() {
    var item = FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z");
    repository.add(FakeControlRepository.with(item, Status.EXECUTING, item.updatedAt()));
    Mockito.when(shadows.get("dev_1", "command")).thenReturn(reported("cr_1", "written", 0));

    assertEquals(List.of(), service.list("dev_1", "executing").items());
    var done = service.list("dev_1", "done").items();
    assertEquals(List.of("cr_1"), done.stream().map(ControlTypes.Item::requestId).toList());
  }

  /** 회귀: 첫 명령의 reported가 온 직후 다음 승인은 E3이 첫 결과를 저장할 때까지 막히고, 두 번째 결과 뒤에도 첫 결과가 남는다. */
  @Test
  void firstResultIsSavedBeforeNextCommandOverwritesShadow() {
    meter();
    repository.add(FakeControlRepository.proposal("cr_1", "dev_1", "2026-11-21T05:30:00Z"));
    repository.add(FakeControlRepository.proposal("cr_2", "dev_1", "2026-11-21T05:31:00Z"));
    var shadow = new ConcurrentHashMap<String, JsonNode>();
    Mockito.doAnswer(
            call -> {
              Object written = call.getArgument(2);
              shadow.put("desired", TestJson.tree(written));
              return EMPTY;
            })
        .when(shadows)
        .updateDesired(Mockito.any(), Mockito.any(), Mockito.any());
    Mockito.when(shadows.get("dev_1", "command"))
        .thenAnswer(call -> new ShadowClient.State(shadow.get("desired"), shadow.get("reported")));
    Consumer<String> written = id -> shadow.put("reported", reported(id, "written", 0).reported());

    service.decide("cr_1", APPROVE, "u");
    written.accept("cr_1");
    assertEquals("CONFLICT", code(() -> service.decide("cr_2", APPROVE, "u")));
    assertEquals(Status.PENDING, repository.get("cr_2").status());
    service.list("dev_1", null); // E3이 첫 결과 저장
    assertEquals(Status.EXECUTING, service.decide("cr_2", APPROVE, "u").status());
    written.accept("cr_2");
    service.list("dev_1", null);

    for (String id : List.of("cr_1", "cr_2")) {
      assertEquals(Status.DONE, repository.get(id).status());
      assertEquals(TestJson.tree("{'maxDemandW': 0}"), repository.get(id).readback());
      assertEquals(
          List.of("proposed", "approved", "executing", "written", "readback_ok"),
          repository.actions(id));
    }
  }
}
