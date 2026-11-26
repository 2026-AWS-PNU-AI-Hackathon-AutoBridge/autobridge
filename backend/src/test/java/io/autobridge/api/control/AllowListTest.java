package io.autobridge.api.control;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.Contracts;
import io.autobridge.api.control.ControlTypes.Command;
import io.autobridge.api.profile.ProfileDoc;
import io.autobridge.api.support.TestJson;
import java.util.List;
import org.junit.jupiter.api.Test;

class AllowListTest {
  static ProfileDoc.Point point(String id, String label, String access, int address) {
    return new ProfileDoc.Point(
        id,
        label,
        "control",
        null,
        new ProfileDoc.Source(5, address + 1, address, 1, "coil", null),
        null,
        null,
        "high",
        new ProfileDoc.Evidence(1, 16, (address + 1) + " " + label),
        access);
  }

  static ProfileDoc profile(ProfileDoc.Point... points) {
    return new ProfileDoc("p_1", 1, null, null, List.of(points), List.of(), null, null);
  }

  static Command command(String name, int address, int value) {
    return new Command(name, address + 1, address, 5, value);
  }

  @Test
  void writePointOutsideBlockListIsAllowed() {
    var profile = profile(point("max_demand_w_reset", "MAX DEMAND W RESET", "write", 1100));
    assertTrue(AllowList.allowed(profile, command("MAX DEMAND W RESET", 1100, 65280)));
    assertFalse(AllowList.allowed(profile, command("MAX DEMAND W RESET", 1100, 0)));
    assertFalse(AllowList.allowed(profile, command("MAX DEMAND W RESET", 1200, 65280)));
  }

  @Test
  void readOnlyPointsAndMissingProfileAreNotAllowed() {
    var profile = profile(point("max_demand_w_reset", "MAX DEMAND W RESET", "read", 1100));
    assertFalse(AllowList.allowed(profile, command("MAX DEMAND W RESET", 1100, 65280)));
    assertFalse(AllowList.allowed(null, command("MAX DEMAND W RESET", 1100, 65280)));
    assertFalse(
        AllowList.allowed(
            profile(point("max_demand_w_reset", "MAX DEMAND W RESET", "write", 1100)),
            new Command("MAX DEMAND W RESET", null, 1100, 5, 65280)));
  }

  @Test
  void onlyMaxDemandResetIsSupported() {
    var other = profile(point("demand_clear", "DEMAND CLEAR", "write", 500));
    assertFalse(AllowList.allowed(other, command("DEMAND CLEAR", 500, 65280)));
  }

  @Test
  void whResetIsBlockedEvenWhenRenamed() {
    var labelled = profile(point("energy_clear", "wh_reset", "write", 1100));
    assertFalse(AllowList.allowed(labelled, command("MONTHLY CLEAR", 1100, 65280)));
    var coil = profile(point("clear", "CLEAR", "write", 0));
    assertFalse(AllowList.allowed(coil, command("CLEAR", 0, 65280)));
    var named = profile(point("clear", "CLEAR", "write", 1100));
    assertFalse(AllowList.allowed(named, command("Wh  RESET", 1100, 65280)));
  }

  /**
   * 공용 판정 사례 (docs/contracts/control-allowlist.cases.json) — 게이트웨이(ai control.allowed)도 같은 파일로 시험해
   * 두 구현이 어긋나지 않게 한다. backend가 기준이다.
   */
  @Test
  void sharedCasesMatchBackendRule() throws Exception {
    var cases = Contracts.read("control-allowlist.cases.json").path("cases");
    assertTrue(cases.size() >= 8, "공용 사례가 너무 적다");
    for (var item : cases) {
      var profile = TestJson.parse(item.path("profile").toString(), ProfileDoc.class);
      var command = TestJson.parse(item.path("command").toString(), Command.class);
      assertEquals(
          item.path("allowed").asBoolean(),
          AllowList.allowed(profile, command),
          item.path("name").asText());
    }
  }
}
