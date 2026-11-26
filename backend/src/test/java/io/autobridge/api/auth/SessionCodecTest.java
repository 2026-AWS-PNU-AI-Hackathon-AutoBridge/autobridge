package io.autobridge.api.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.autobridge.api.support.TestJson;
import org.junit.jupiter.api.Test;

class SessionCodecTest {
  @Test
  void acceptsOwnCookieAndRejectsTampering() {
    var codec = new SessionCodec("local-dev-session-key-at-least-32-characters", TestJson.JSON);
    String token = codec.issue("usr_01ABC", Role.MEMBER);
    assertEquals("usr_01ABC", codec.verify(token).userId());
    assertNull(codec.verify((token.charAt(0) == 'A' ? "B" : "A") + token.substring(1)));
  }

  @Test
  void rejectsShortKey() {
    assertThrows(IllegalStateException.class, () -> new SessionCodec("short", TestJson.JSON));
  }
}
