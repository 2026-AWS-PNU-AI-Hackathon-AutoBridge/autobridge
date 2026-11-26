package io.autobridge.api.common;

import java.time.Clock;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/**
 * 키별 토큰 버킷(메모리). 버킷은 limit개로 시작해 window마다 limit개가 고르게 다시 찬다. 작업(프로세스)마다 따로 세므로 ECS 작업 수만큼 한도가 늘어난다
 * — 지금은 평소 1개라 이 방식으로 충분하다.
 */
public class RateLimiter {
  private static final int SWEEP_EVERY = 10_000;
  private final long limit;
  private final long windowNanos;
  private final Clock clock;
  private final Map<String, Bucket> buckets = new ConcurrentHashMap<>();
  private final AtomicLong calls = new AtomicLong();

  public RateLimiter(long limit, Duration window, Clock clock) {
    if (limit < 1) throw new IllegalArgumentException("limit must be 1 or more");
    this.limit = limit;
    this.windowNanos = window.toNanos();
    this.clock = clock;
  }

  /** 토큰 하나를 쓴다. 남았으면 Duration.ZERO, 없으면 다음 토큰까지 기다릴 시간. */
  public Duration acquire(String key) {
    long now = nanos();
    if (calls.incrementAndGet() % SWEEP_EVERY == 0) sweep(now);
    Bucket bucket = buckets.computeIfAbsent(key, k -> new Bucket(limit, now));
    synchronized (bucket) {
      refill(bucket, now);
      if (bucket.tokens >= 1) {
        bucket.tokens -= 1;
        return Duration.ZERO;
      }
      double perToken = (double) windowNanos / limit;
      return Duration.ofNanos((long) Math.ceil((1 - bucket.tokens) * perToken));
    }
  }

  private void refill(Bucket bucket, long now) {
    double gained = (double) (now - bucket.updated) * limit / windowNanos;
    bucket.tokens = Math.min(limit, bucket.tokens + gained);
    bucket.updated = now;
  }

  /** 가득 찬(오래 쓰지 않은) 버킷을 지워 메모리가 키 수만큼 계속 늘지 않게. */
  private void sweep(long now) {
    buckets
        .entrySet()
        .removeIf(entry -> {
          synchronized (entry.getValue()) {
            refill(entry.getValue(), now);
            return entry.getValue().tokens >= limit;
          }
        });
  }

  private long nanos() {
    Duration since = Duration.between(java.time.Instant.EPOCH, clock.instant());
    return since.toNanos();
  }

  private static final class Bucket {
    double tokens;
    long updated;

    Bucket(long tokens, long updated) {
      this.tokens = tokens;
      this.updated = updated;
    }
  }
}
