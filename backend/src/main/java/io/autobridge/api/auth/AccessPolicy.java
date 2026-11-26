package io.autobridge.api.auth;

import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 로그인 허용 목록의 기준 구현. Google 계정 → 역할. 관리자 목록이면 admin, 허용 이메일 · 도메인이면 member, 그 밖은 null(들어올 수 없음). 허용
 * 목록이 둘 다 비면 관리자만 들어온다. 로그인 때와 요청마다 지금 설정으로 다시 정하므로 목록에서 빼면 바로 막힌다.
 */
public class AccessPolicy {
  private final Set<String> admins;
  private final Set<String> emails;
  private final Set<String> domains;

  public AccessPolicy(String admins, String emails, String domains) {
    this.admins = parse(admins);
    this.emails = parse(emails);
    this.domains =
        parse(domains).stream()
            .map(d -> d.startsWith("@") ? d.substring(1) : d)
            .collect(Collectors.toSet());
  }

  /** ADMIN · MEMBER · null(거절). */
  public Role roleFor(String email) {
    if (email == null || email.isBlank()) return null;
    String normalized = email.strip().toLowerCase(Locale.ROOT);
    if (admins.contains(normalized)) return Role.ADMIN;
    if (emails.contains(normalized)) return Role.MEMBER;
    int at = normalized.lastIndexOf('@');
    return at > 0 && domains.contains(normalized.substring(at + 1)) ? Role.MEMBER : null;
  }

  /** 쉼표 · 공백 · 줄바꿈으로 나눈 목록. 빈 토큰은 버린다(SSM은 빈 값을 못 받아 빈 목록을 ","로 둔다). */
  static Set<String> parse(String raw) {
    if (raw == null) return Set.of();
    return Arrays.stream(raw.split("[,\\s]+"))
        .map(s -> s.strip().toLowerCase(Locale.ROOT))
        .filter(s -> !s.isEmpty())
        .collect(Collectors.toUnmodifiableSet());
  }
}
