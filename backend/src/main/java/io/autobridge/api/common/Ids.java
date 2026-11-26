package io.autobridge.api.common;

import java.math.BigInteger;
import java.security.SecureRandom;
import java.time.Instant;

public final class Ids {
  private static final char[] BASE32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ".toCharArray();
  private static final SecureRandom RANDOM = new SecureRandom();

  private Ids() {}

  public static String next(String prefix) {
    byte[] bytes = new byte[16];
    long time = Instant.now().toEpochMilli();
    for (int index = 5; index >= 0; index--) {
      bytes[index] = (byte) time;
      time >>>= 8;
    }
    byte[] random = new byte[10];
    RANDOM.nextBytes(random);
    System.arraycopy(random, 0, bytes, 6, 10);
    BigInteger value = new BigInteger(1, bytes);
    char[] encoded = new char[26];
    for (int index = 25; index >= 0; index--) {
      encoded[index] = BASE32[value.and(BigInteger.valueOf(31)).intValue()];
      value = value.shiftRight(5);
    }
    return prefix + new String(encoded);
  }
}
