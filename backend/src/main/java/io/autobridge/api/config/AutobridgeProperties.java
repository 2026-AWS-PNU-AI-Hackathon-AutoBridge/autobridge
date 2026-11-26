package io.autobridge.api.config;

import java.time.Duration;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code autobridge.*} 설정 전부 (application.yml). 서비스는 이 record 하나를 주입받는다. 운영(aws 프로필)의 필수 값 검사는
 * {@link AwsSettings}가 따로 한다.
 *
 * @param meterDevices 가상 미터 설비 ID (쉼표 목록). {@code *}는 로컬 전용 — 모든 설비가 가상 미터 하나를 본다
 */
@ConfigurationProperties("autobridge")
public record AutobridgeProperties(
    @DefaultValue("google") String authMode,
    @DefaultValue("") String sessionKey,
    @DefaultValue("") String adminEmails,
    @DefaultValue("") String allowedEmails,
    @DefaultValue("") String allowedDomains,
    @DefaultValue("") String publicUrl,
    @DefaultValue("") String edgeSecret,
    @DefaultValue("") String bucket,
    @DefaultValue("autobridge_") String tablePrefix,
    @DefaultValue("") String dynamodbEndpoint,
    @DefaultValue("") String s3Endpoint,
    @DefaultValue("") String s3PublicEndpoint,
    @DefaultValue("") String sfnPipelineArn,
    @DefaultValue("") String aiApiUrl,
    @DefaultValue("") String internalToken,
    @DefaultValue("main") String site,
    @DefaultValue("") String iotDataEndpoint,
    @DefaultValue("") String edgeUrl,
    @DefaultValue("") Set<String> meterDevices,
    @DefaultValue RateLimit rateLimit,
    @DefaultValue Health health) {

  public static final String ANY_METER = "*";

  public AutobridgeProperties {
    meterDevices =
        meterDevices == null
            ? Set.of()
            : meterDevices.stream()
                .map(String::strip)
                .filter(id -> !id.isEmpty())
                .collect(Collectors.toUnmodifiableSet());
  }

  /** 요청 수 제한 — 메모리 토큰 버킷이라 ECS 작업마다 따로 센다. */
  public record RateLimit(
      @DefaultValue("true") boolean enabled,
      @DefaultValue("30") int writePerMinute,
      @DefaultValue("5") int aiPerMinute,
      @DefaultValue("100") int aiPerDay,
      @DefaultValue("10") int loginPerMinute) {}

  /** 하위 서비스 상태 확인(health group downstream)의 항목별 시간 한도. */
  public record Health(@DefaultValue("2s") Duration timeout) {}

  /** 테이블 이름 = 접두사 + 이름 (예: autobridge_jobs). */
  public String table(String name) {
    return tablePrefix + name;
  }

  public boolean googleAuth() {
    return "google".equals(authMode);
  }

  /** IoT Core 모드 (끝점이 있으면 Thing · named Shadow를 IoT Core에서 쓴다). */
  public boolean iotCore() {
    return !iotDataEndpoint.isBlank();
  }

  /** 제어 쓰기 · 가상 미터 조작을 허용하는 설비인지. */
  public boolean meter(String deviceId) {
    return meterDevices.contains(ANY_METER) || meterDevices.contains(deviceId);
  }
}
