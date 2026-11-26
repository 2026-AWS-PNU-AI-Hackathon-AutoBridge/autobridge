package io.autobridge.api.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.auth.AuthController.DevLoginController.DevLogin;
import io.autobridge.api.auth.AuthController.DevLoginController.DevSession;
import io.autobridge.api.support.TestJson;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.mock.web.MockHttpServletResponse;

class AuthControllerTest {
  private final SessionCodec codec =
      new SessionCodec("local-dev-session-key-at-least-32-characters", TestJson.JSON);
  private final UserRepository users = Mockito.mock(UserRepository.class);
  private final SessionFilter sessions =
      new SessionFilter(
          codec, new AccessPolicy("", "", ""), users, false, java.time.Clock.systemUTC());
  private final AuthController controller = new AuthController(users, sessions, false);

  /** dev-login 응답 쿠키의 세션 → /me */
  private SessionCodec.SessionUser devLogin(
      AuthController.DevLoginController.DevLogin body,
      AuthController.DevLoginController.DevSession reply) {
    var response = new MockHttpServletResponse();
    assertEquals(reply, new AuthController.DevLoginController(codec).login(response, body));
    String cookie = response.getHeader("Set-Cookie");
    String token = cookie.substring("AB_SESSION=".length(), cookie.indexOf(';'));
    return codec.verify(token);
  }

  @Test
  void devLoginChoosesAdminOrMember() {
    var admin = devLogin(null, new DevSession("usr_dev", Role.ADMIN));
    assertEquals(Role.ADMIN, controller.me(admin).role());
    assertEquals("Local Developer", controller.me(admin).name());
    var member = devLogin(new DevLogin("member"), new DevSession("usr_dev_member", Role.MEMBER));
    var me = controller.me(member);
    assertEquals("usr_dev_member", me.userId());
    assertEquals(Role.MEMBER, me.role());
    assertEquals("member@localhost", me.email());
    // 모르는 역할은 관리자 (권한을 넓히는 값은 받지 않음 — admin · member뿐)
    devLogin(new DevLogin("owner"), new DevSession("usr_dev", Role.ADMIN));
    assertEquals(
        "{\"userId\":\"usr_dev\",\"role\":\"admin\"}",
        TestJson.write(new DevSession("usr_dev", Role.ADMIN)));
  }

  @Test
  void localMeReturnsDeveloperIdentity() {
    var me = controller.me(new SessionCodec.SessionUser("usr_dev", Role.ADMIN, Long.MAX_VALUE));
    assertEquals("usr_dev", me.userId());
    assertEquals(Role.ADMIN, me.role());
  }

  @Test
  void logoutExpiresSessionCookie() {
    var response = new MockHttpServletResponse();
    assertEquals(204, controller.logout(null, response).getStatusCode().value());
    String cookie = response.getHeader("Set-Cookie");
    assertTrue(cookie.contains("AB_SESSION="));
    assertTrue(cookie.contains("Max-Age=0"));
  }

  @Test
  void googleLogoutRevokesEverySessionOfTheAccount() {
    Mockito.when(users.revokeSessions("google-sub")).thenReturn(4L);
    var user =
        new SessionCodec.SessionUser(
            "usr_01ABC", Role.MEMBER, Long.MAX_VALUE, "a@example.com", "google-sub", 3);
    controller.logout(user, new MockHttpServletResponse());
    Mockito.verify(users).revokeSessions("google-sub");
  }

  @Test
  void googleMeUsesCurrentRoleNotStoredRole() {
    Mockito.when(users.byUserId("usr_01ABC"))
        .thenReturn(
            new AuthController.Me(
                "usr_01ABC", "a@example.com", "A", null, Role.ADMIN, "2026-11-01T00:00:00Z"));
    var user =
        new SessionCodec.SessionUser(
            "usr_01ABC", Role.MEMBER, Long.MAX_VALUE, "a@example.com", "google-sub", 0);
    assertEquals(Role.MEMBER, controller.me(user).role());
  }
}
