package io.autobridge.api.common;

import org.springframework.security.core.context.SecurityContextHolder;

/**
 * 로그인한 사용자 (보안 체인이 SecurityContext에 넣는 principal). common은 이 인터페이스만 알고 구현은 auth 패키지의 세션 사용자가 맡는다.
 * 그래서 common이 auth에 기대지 않는다.
 */
public interface AuthenticatedUser {
  String userId();

  /** 지금 요청의 사용자 ID. 로그인 전이면 null. */
  static String currentUserId() {
    var authentication = SecurityContextHolder.getContext().getAuthentication();
    return authentication != null && authentication.getPrincipal() instanceof AuthenticatedUser user
        ? user.userId()
        : null;
  }
}
