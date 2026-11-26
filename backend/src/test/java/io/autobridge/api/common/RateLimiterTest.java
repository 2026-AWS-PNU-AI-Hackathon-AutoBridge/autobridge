package io.autobridge.api.common;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class RateLimiterTest {
  private final AtomicReference<Instant> now =
      new AtomicReference<>(Instant.parse("2026-11-23T00:00:00Z"));
  private final Clock clock =
      new Clock() {
        public ZoneId getZone() {
          return ZoneOffset.UTC;
        }

        public Clock withZone(ZoneId zone) {
          return this;
        }

        public Instant instant() {
          return now.get();
        }
      };

  @Test
  void allowsLimitPerWindowAndRefillsEvenly() {
    var limiter = new RateLimiter(3, Duration.ofMinutes(1), clock);
    for (int i = 0; i < 3; i++) assertEquals(Duration.ZERO, limiter.acquire("a"));
    var wait = limiter.acquire("a");
    assertTrue(
        wait.compareTo(Duration.ofSeconds(19)) > 0 && wait.compareTo(Duration.ofSeconds(21)) < 0,
        wait.toString());
    assertEquals(Duration.ZERO, limiter.acquire("b")); // 키마다 따로
    now.set(now.get().plusSeconds(20));
    assertEquals(Duration.ZERO, limiter.acquire("a"));
    assertTrue(limiter.acquire("a").compareTo(Duration.ZERO) > 0);
  }
}
