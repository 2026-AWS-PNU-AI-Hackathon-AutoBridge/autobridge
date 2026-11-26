package io.autobridge.api.registry;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.ai.AiApiClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.device.ConnectionSettings;
import io.autobridge.api.device.Device;
import io.autobridge.api.device.DeviceProvisioner;
import io.autobridge.api.profile.ProfileStore;
import io.autobridge.api.registry.RegistryRepository.Entry;
import io.autobridge.api.registry.RegistryRepository.RegressionRun;
import io.autobridge.api.registry.RegistryService.DeviceCreate;
import io.autobridge.api.support.FakeS3;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProfiles;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.support.TestValidation;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import tools.jackson.core.JacksonException;

class RegistryServiceTest {
  final RegistryRepository repository = Mockito.mock(RegistryRepository.class);
  final AiApiClient ai = Mockito.mock(AiApiClient.class);
  final DeviceProvisioner provisioner = Mockito.mock(DeviceProvisioner.class);
  final FakeS3 s3 = new FakeS3();
  final RegistryService service =
      new RegistryService(
          repository,
          ai,
          provisioner,
          new ProfileStore(s3.client, TestJson.JSON, TestProps.props()),
          TestProps.props());

  static final String CONNECTION =
      "{'transport': 'modbus_tcp', 'host': '10.0.2.21', 'port': 5020, 'slaveId': 1, 'baud': null,"
          + " 'parity': null, 'deviceInstance': null, 'pollMs': 1000}";

  static Entry profile(String id, int version, String createdAt) {
    return new Entry(
        id,
        version,
        "LS ELECTRIC",
        "GIMAC1000",
        "V4." + version,
        createdAt,
        "engineer-01",
        "approved",
        41,
        "profiles/" + id + "/v" + version + "/profile.json",
        null);
  }

  static DeviceCreate create(String extra) {
    return TestJson.read(
        "{'profileId': 'prof_a', 'version': 1, 'name': 'PM-02', 'site': 'main', 'floor': '2F',"
            + " 'connection': "
            + CONNECTION
            + extra
            + "}",
        DeviceCreate.class);
  }

  static RegistryService.QuickTestResult quick(int passed, int total, String failed) {
    return TestJson.read(
        "{'passed': %d, 'total': %d, 'failed': %s}".formatted(passed, total, failed),
        RegistryService.QuickTestResult.class);
  }

  @Test
  void detailSummarizesVersionsAndMemory() {
    var version =
        new Entry(
            "profile_1",
            2,
            "LS ELECTRIC",
            "GIMAC1000",
            "V4.2",
            "t",
            "u",
            "r",
            41,
            null,
            TestJson.tree("[{'key': 'x', 'value': 'y'}]"));
    Mockito.when(repository.versions("profile_1")).thenReturn(List.of(version));

    var detail = service.detail("profile_1", null);

    assertEquals("profile_1", detail.profileId());
    assertEquals("LS ELECTRIC", detail.vendor());
    assertEquals(41, detail.versions().getFirst().pointsCount());
    assertEquals(1, detail.memory().size());
    assertNull(detail.points());
  }

  @Test
  void detailOfVersionReadsPointsFromProfileFile() {
    var v1 = profile("prof_ls", 1, "2026-11-21T05:02:00Z");
    Mockito.when(repository.versions("prof_ls")).thenReturn(List.of(v1));
    Mockito.when(repository.version("prof_ls", 1)).thenReturn(v1);
    s3.with("profiles/prof_ls/v1/profile.json", TestProfiles.bytes());

    var detail = service.detail("prof_ls", 1);

    assertEquals(1, detail.selectedVersion());
    assertEquals(
        List.of("energy_active_import", "volt_avg"),
        detail.points().stream().map(RegistryService.PointView::pointId).toList());
    assertEquals(30033, detail.points().getFirst().source().register());
    assertEquals("read", detail.points().getFirst().access());
    // 판이 없거나 0 이하면 404 · 400, 파일이 없으면 404
    assertEquals("NOT_FOUND", code(() -> service.detail("prof_ls", 9)));
    assertEquals("VALIDATION_FAILED", code(() -> service.detail("prof_ls", 0)));
    Mockito.when(repository.version("prof_ls", 2)).thenReturn(profile("prof_ls", 2, "t"));
    assertEquals("NOT_FOUND", code(() -> service.detail("prof_ls", 2)));
    assertEquals("NOT_FOUND", code(() -> service.detail("prof_none", 1)));
  }

  static String code(Runnable call) {
    return assertThrows(ApiException.class, call::run).code();
  }

  @Test
  void identifySendsOnlyConnectionAndPassesResultThrough() {
    var body =
        TestJson.read("{'connection': " + CONNECTION + "}", RegistryService.IdentifyRequest.class);
    Mockito.when(ai.post(Mockito.eq("/v1/devices/identify"), Mockito.any(), Mockito.any()))
        .thenReturn(TestJson.tree("{'vendor': 'Acme'}"));

    assertEquals("Acme", service.identify(body).path("vendor").asString());
    var sent = ArgumentCaptor.forClass(Object.class);
    Mockito.verify(ai).post(Mockito.eq("/v1/devices/identify"), sent.capture(), Mockito.any());
    assertEquals(
        TestJson.tree("{'connection': " + CONNECTION + "}"), TestJson.tree(sent.getValue()));
    assertEquals(
        Set.of("connection"), TestValidation.invalid(new RegistryService.IdentifyRequest(null)));
  }

  @Test
  void listKeepsLatestVersionAndCountsDevicesAndRegression() {
    Mockito.when(repository.all())
        .thenReturn(
            List.of(
                profile("prof_a", 1, "2026-11-21T05:00:00Z"),
                profile("prof_a", 2, "2026-11-21T07:00:00Z"),
                profile("prof_b", 1, "2026-11-21T05:00:00Z"),
                profile("prof_new", 1, "2026-11-22T00:00:00Z")));
    Mockito.when(repository.deviceCounts()).thenReturn(Map.of("prof_a", 2));
    Mockito.when(repository.latestRegression("main"))
        .thenReturn(new RegressionRun("2026-11-21T06:00:00Z", 0.8));

    var items = service.list().items();

    assertEquals(
        List.of("prof_a", "prof_b", "prof_new"),
        items.stream().map(RegistryService.ProfileSummary::profileId).toList());
    assertEquals(2, items.get(0).latestVersion());
    assertEquals("V4.2", items.get(0).docVersion());
    assertEquals(2, items.get(0).devicesCount());
    assertEquals(0, items.get(1).devicesCount());
    assertEquals(0.8, items.get(0).lastRegression().passRate());
    assertEquals(0.8, items.get(1).lastRegression().passRate());
    assertNull(items.get(2).lastRegression());
  }

  @Test
  void connectRunsQuickTestThenProvisionsDeviceThingAndConfig() {
    Mockito.when(repository.version("prof_a", 1)).thenReturn(profile("prof_a", 1, "t"));
    Mockito.when(
            ai.post(
                Mockito.eq("/v1/devices/quick-test"),
                Mockito.any(),
                Mockito.eq(RegistryService.QUICK_TEST_TIMEOUT),
                Mockito.eq(RegistryService.QuickTestResult.class)))
        .thenReturn(quick(24, 24, "[]"));

    var created = service.connect(create(""));

    assertTrue(created.deviceId().startsWith("dev_"));
    assertEquals(new RegistryService.QuickTest(24, 24), created.quickTest());
    var device = ArgumentCaptor.forClass(Device.class);
    var config = ArgumentCaptor.forClass(DeviceProvisioner.ConfigDesired.class);
    Mockito.verify(provisioner).provision(device.capture(), config.capture());
    assertEquals(created.deviceId(), device.getValue().deviceId());
    assertEquals("modbus_tcp", device.getValue().transport());
    assertEquals("GIMAC1000", device.getValue().model());
    assertEquals(1, device.getValue().profileVersion());
    assertEquals(false, device.getValue().fromCache());
    assertEquals("profiles/prof_a/v1/profile.json", config.getValue().s3Key());
    assertEquals(
        TestJson.read(CONNECTION, ConnectionSettings.class), config.getValue().connection());
  }

  @Test
  void connectFailsWithoutProvisioningWhenQuickTestFailsOrProfileMissing() {
    Mockito.when(repository.version("prof_a", 1)).thenReturn(profile("prof_a", 1, "t"));
    Mockito.when(
            ai.post(
                Mockito.any(),
                Mockito.any(),
                Mockito.any(),
                Mockito.eq(RegistryService.QuickTestResult.class)))
        .thenReturn(quick(23, 24, "['volt']"));
    assertEquals("CONFLICT", code(() -> service.connect(create(""))));
    Mockito.when(
            ai.post(
                Mockito.any(),
                Mockito.any(),
                Mockito.any(),
                Mockito.eq(RegistryService.QuickTestResult.class)))
        .thenReturn(quick(24, 24, "['volt']"));
    assertEquals("CONFLICT", code(() -> service.connect(create(""))));
    Mockito.when(
            ai.post(
                Mockito.any(),
                Mockito.any(),
                Mockito.any(),
                Mockito.eq(RegistryService.QuickTestResult.class)))
        .thenReturn(
            TestJson.read("{'passed': 24, 'total': 24}", RegistryService.QuickTestResult.class));
    assertEquals("UPSTREAM_AI_FAILED", code(() -> service.connect(create(""))));
    Mockito.when(repository.version("prof_a", 9)).thenReturn(null);
    assertEquals("NOT_FOUND", code(() -> service.connect(create(", 'version': 9"))));
    Mockito.verifyNoInteractions(provisioner);
  }

  /** 계약 밖 요청은 조회 · I6 전에 400 (본문을 읽을 때 또는 @Valid). */
  @Test
  void badRequestsNeverReachTheService() {
    for (var bad :
        List.of(
            // null 허용 칸도 본문에 있어야 한다
            ", 'connection': " + CONNECTION.replace(" 'baud': null,", ""),
            ", 'connection': " + CONNECTION.replace("modbus_tcp", "serial"),
            ", 'version': 1.5",
            ", 'version': 4294967297",
            ", 'connection': " + CONNECTION.replace("5020", "2147483648")))
      assertThrows(JacksonException.class, () -> create(bad), bad);
    assertEquals(
        Set.of("connection", "floor", "name", "profileId", "site", "version"),
        TestValidation.invalid(new DeviceCreate(null, null, null, " ", null, null)));
    // 바깥 AI 응답이 int32를 넘으면 502 (읽기 실패 → AiApiClient가 UPSTREAM_AI_FAILED)
    assertThrows(
        JacksonException.class,
        () ->
            TestJson.read(
                "{'passed': 4294967296, 'total': 4294967296, 'failed': []}",
                RegistryService.QuickTestResult.class));
  }
}
