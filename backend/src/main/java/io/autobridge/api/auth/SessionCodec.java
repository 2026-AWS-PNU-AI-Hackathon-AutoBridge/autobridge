package io.autobridge.api.auth;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import io.autobridge.api.common.AuthenticatedUser;
import io.autobridge.api.config.AutobridgeProperties;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/**
 * 서버에 저장하지 않는 서명 토큰(HMAC-SHA256). 세션 쿠키와 로그인 시작 쿠키가 같은 키로 서명한다. 회수는 users의 sessionVersion으로
 * 한다(SessionFilter).
 */
@Component
public class SessionCodec {
  public static final Duration LIFETIME = Duration.ofHours(8);
  private static final Logger log = LoggerFactory.getLogger(SessionCodec.class);
  private final byte[] key;
  private final JsonMapper mapper;

  @Autowired
  public SessionCodec(AutobridgeProperties properties, JsonMapper mapper) {
    this(properties.sessionKey(), mapper);
  }

  public SessionCodec(String key, JsonMapper mapper) {
    if (key == null || key.length() < 32)
      throw new IllegalStateException("AUTOBRIDGE_SESSION_KEY must have at least 32 characters");
    this.key = key.getBytes(StandardCharsets.UTF_8);
    this.mapper = mapper;
  }

  /** 개발용 로그인 세션 (계정 저장소 없음). */
  public String issue(String userId, Role role) {
    return issue(new SessionUser(userId, role, expiry(), null, null, 0));
  }

  /** Google 계정 세션 — 계정 키(sub)와 발급 때의 sessionVersion을 담는다. */
  public String issue(String userId, Role role, String email, String sub, long version) {
    return issue(new SessionUser(userId, role, expiry(), email, sub, version));
  }

  private String issue(SessionUser user) {
    return seal(mapper.writeValueAsBytes(user));
  }

  /** 서명 · 만료가 맞으면 사용자, 아니면 null. 받지 않은 이유는 debug 로그로 남긴다. */
  public SessionUser verify(String token) {
    byte[] payload = open(token);
    if (payload == null) {
      log.debug("세션 토큰 서명이 맞지 않음");
      return null;
    }
    try {
      SessionUser user = mapper.readValue(payload, SessionUser.class);
      if (user.expiresAt() > Instant.now().getEpochSecond()) return user;
      log.debug("만료된 세션 토큰");
      return null;
    } catch (JacksonException | IllegalArgumentException broken) {
      log.debug("세션 토큰을 읽을 수 없음: {}", broken.getMessage());
      return null;
    }
  }

  /** payload를 base64url + "." + 서명으로. */
  String seal(byte[] payload) {
    String body = Base64.getUrlEncoder().withoutPadding().encodeToString(payload);
    return body + "." + Base64.getUrlEncoder().withoutPadding().encodeToString(sign(body));
  }

  /** 서명이 맞으면 payload, 아니면 null. */
  byte[] open(String token) {
    if (token == null) return null;
    String[] parts = token.split("\\.", -1);
    try {
      if (parts.length != 2
          || !MessageDigest.isEqual(Base64.getUrlDecoder().decode(parts[1]), sign(parts[0])))
        return null;
      return Base64.getUrlDecoder().decode(parts[0]);
    } catch (IllegalArgumentException malformed) {
      return null;
    }
  }

  private byte[] sign(String text) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(key, "HmacSHA256"));
      return mac.doFinal(text.getBytes(StandardCharsets.UTF_8));
    } catch (GeneralSecurityException error) {
      throw new IllegalStateException("HmacSHA256 unavailable", error);
    }
  }

  private static long expiry() {
    return Instant.now().plus(LIFETIME).getEpochSecond();
  }

  /** email · sub는 Google 세션에만 있다(개발용 로그인은 null). */
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record SessionUser(
      String userId, Role role, long expiresAt, String email, String sub, long version)
      implements AuthenticatedUser {
    public SessionUser(String userId, Role role, long expiresAt) {
      this(userId, role, expiresAt, null, null, 0);
    }

    SessionUser withRole(Role next) {
      return new SessionUser(userId, next, expiresAt, email, sub, version);
    }
  }
}
