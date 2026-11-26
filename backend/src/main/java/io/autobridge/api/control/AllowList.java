package io.autobridge.api.control;

import io.autobridge.api.control.ControlTypes.Command;
import io.autobridge.api.profile.ProfileDoc;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Stream;

/**
 * E4 허용 목록 재검사 — 제어 쓰기 규칙의 기준 구현. 게이트웨이(ai {@code control.allowed})는 같은 규칙을 한 번 더 본다. 두 구현이 같은 판정을
 * 내는지는 공용 사례 파일 {@code docs/contracts/control-allowlist.cases.json}로 시험한다.
 *
 * <p>허용: 5번 명령 켜기(65280) · 지원하는 칸(MAX DEMAND W RESET, 1100) · 프로파일에 같은 address · register의 {@code
 * access=write} 5번 포인트가 있고, 그 포인트가 차단 목록 밖. 차단: 요청 이름 · 포인트 ID · 이름 · 근거 글에 {@code WH RESET}(밑줄 ·
 * 공백 · 대소문자 무시)이 있거나 칸 주소가 Wh RESET 코일(0).
 */
public final class AllowList {
  static final int WRITE_COIL_FC = 5;
  static final int COIL_ON = 0xFF00;
  static final Set<String> BLOCKED = Set.of("WH RESET");
  static final Set<Integer> BLOCKED_COILS = Set.of(0);
  // MAX DEMAND W RESET → 다시 읽어 maxDemandW로 확인 (ShadowCommandReconciler.readbackMatches)
  static final Set<Integer> SUPPORTED_COILS = Set.of(1100);

  private AllowList() {}

  public static boolean allowed(ProfileDoc profile, Command command) {
    if (profile == null || command == null) return false;
    if (command.address() == null || command.register() == null) return false;
    if (!Objects.equals(command.fc(), WRITE_COIL_FC) || !Objects.equals(command.value(), COIL_ON))
      return false;
    if (!SUPPORTED_COILS.contains(command.address())) return false;
    var targets =
        profile.points().stream()
            .filter(Objects::nonNull)
            .filter(ProfileDoc.Point::writable)
            .filter(point ->
                point.source() != null
                    && Objects.equals(point.source().fc(), WRITE_COIL_FC)
                    && Objects.equals(point.source().address(), command.address())
                    && Objects.equals(point.source().register(), command.register()))
            .toList();
    return !targets.isEmpty() && targets.stream().noneMatch(point -> blocked(point, command));
  }

  static boolean blocked(ProfileDoc.Point point, Command command) {
    var evidence = point.evidence() == null ? null : point.evidence().text();
    boolean named =
        Stream.of(command.name(), point.pointId(), point.labelKo(), evidence)
            .filter(Objects::nonNull)
            .map(AllowList::normalize)
            .anyMatch(text -> BLOCKED.stream().anyMatch(text::contains));
    return named || point.source() != null && BLOCKED_COILS.contains(point.source().address());
  }

  static String normalize(String text) {
    return String.join(" ", text.toUpperCase().replace('_', ' ').trim().split("\\s+"));
  }
}
