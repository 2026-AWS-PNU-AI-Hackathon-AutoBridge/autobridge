package io.autobridge.api.auth;

import io.autobridge.api.config.AutobridgeProperties;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 내 계정(G1) · 로그아웃(G2), local 프로필의 개발용 로그인. */
@RestController
@RequestMapping("/v1")
public class AuthController {
  private final boolean secureCookie;
  private final UserRepository users;
  private final SessionFilter sessions;

  @Autowired
  public AuthController(
      UserRepository users, SessionFilter sessions, AutobridgeProperties properties) {
    this(users, sessions, properties.googleAuth());
  }

  AuthController(UserRepository users, SessionFilter sessions, boolean secureCookie) {
    this.users = users;
    this.sessions = sessions;
    this.secureCookie = secureCookie;
  }

  /** 계약 Me. */
  public record Me(
      String userId, String email, String name, String pictureUrl, Role role, String createdAt) {
    Me withRole(Role next) {
      return new Me(userId, email, name, pictureUrl, next, createdAt);
    }
  }

  @GetMapping("/me")
  public Me me(@AuthenticationPrincipal SessionCodec.SessionUser user) {
    if (user.sub() == null) return DevLoginController.identity(user);
    // 저장된 값이 아니라 지금 허용 목록으로 정한 역할
    return users.byUserId(user.userId()).withRole(user.role());
  }

  /** 쿠키를 지우고, Google 세션이면 이 계정의 다른 세션(다른 브라우저 · 훔친 쿠키)도 함께 무효로 한다. */
  @PostMapping("/auth/logout")
  public ResponseEntity<Void> logout(
      @AuthenticationPrincipal SessionCodec.SessionUser user, HttpServletResponse response) {
    if (user != null && user.sub() != null)
      sessions.remember(user.sub(), users.revokeSessions(user.sub()));
    response.addHeader(
        "Set-Cookie",
        ResponseCookie.from("AB_SESSION", "")
            .httpOnly(true)
            .secure(secureCookie)
            .sameSite("Lax")
            .path("/")
            .maxAge(0)
            .build()
            .toString());
    return ResponseEntity.noContent().build();
  }

  @RestController
  @RequestMapping("/v1/auth")
  @Profile("local")
  public static class DevLoginController {
    static final String ADMIN_ID = "usr_dev";
    static final String MEMBER_ID = "usr_dev_member";
    private final SessionCodec codec;

    public DevLoginController(SessionCodec codec) {
      this.codec = codec;
    }

    /** 본문 {"role": "admin" | "member"} — member만 일반 멤버, 그 밖(없음 포함)은 관리자. */
    public record DevLogin(String role) {}

    public record DevSession(String userId, Role role) {}

    @PostMapping("/dev-login")
    public DevSession login(
        HttpServletResponse response, @RequestBody(required = false) DevLogin body) {
      boolean member = body != null && Role.MEMBER.value().equals(body.role());
      String userId = member ? MEMBER_ID : ADMIN_ID;
      Role role = member ? Role.MEMBER : Role.ADMIN;
      response.addHeader(
          "Set-Cookie",
          ResponseCookie.from("AB_SESSION", codec.issue(userId, role))
              .httpOnly(true)
              .secure(false)
              .sameSite("Lax")
              .path("/")
              .maxAge(SessionCodec.LIFETIME)
              .build()
              .toString());
      return new DevSession(userId, role);
    }

    static Me identity(SessionCodec.SessionUser user) {
      boolean member = MEMBER_ID.equals(user.userId());
      return new Me(
          user.userId(),
          member ? "member@localhost" : "dev@localhost",
          member ? "Local Member" : "Local Developer",
          null,
          user.role(),
          "1970-01-01T00:00:00Z");
    }
  }
}
