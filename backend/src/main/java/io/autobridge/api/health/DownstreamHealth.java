package io.autobridge.api.health;

import io.autobridge.api.ai.AiApiClient;
import io.autobridge.api.config.AutobridgeProperties;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.Callable;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import software.amazon.awssdk.awscore.AwsRequestOverrideConfiguration;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.GetItemRequest;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;

/**
 * 하위 서비스 상태 확인 — health group {@code downstream} ({@code /api/actuator/health/downstream}, 배포 뒤 스모크
 * L2). 항목마다 짧은 시간 한도(autobridge.health.timeout, 기본 2초)를 둔다. 하나라도 DOWN이면 503.
 *
 * <ul>
 *   <li>aiApi: ai-api {@code GET /health}
 *   <li>edgeGateway: 게이트웨이 {@code GET /health} (주소가 없으면 UNKNOWN — 메모리 Shadow 모드)
 *   <li>dynamoDb: 멱등 테이블 GetItem 한 번 (없는 키)
 *   <li>s3Storage: 버킷 profiles/ 목록 한 개
 * </ul>
 *
 * 생존 확인(liveness)에는 넣지 않는다 — 하위 서비스 장애로 backend 작업이 다시 시작되지 않게.
 */
@Configuration
public class DownstreamHealth {
  private static final String PROBE_KEY = "health#probe";

  @Bean
  HealthIndicator aiApi(AiApiClient ai, AutobridgeProperties properties) {
    Duration timeout = properties.health().timeout();
    return () -> check(() -> ai.healthy(timeout), Map.of("url", "/health"));
  }

  @Bean
  HealthIndicator edgeGateway(AutobridgeProperties properties) {
    String edge = properties.edgeUrl().replaceAll("/+$", "");
    Duration timeout = properties.health().timeout();
    var http =
        HttpClient.newBuilder()
            .version(HttpClient.Version.HTTP_1_1)
            .connectTimeout(timeout)
            .build();
    return () -> {
      if (edge.isBlank())
        return Health.unknown().withDetail("reason", "edge-url not configured").build();
      return check(
          () ->
              http.send(
                              HttpRequest.newBuilder(URI.create(edge + "/health"))
                                  .timeout(timeout)
                                  .GET()
                                  .build(),
                              HttpResponse.BodyHandlers.discarding())
                          .statusCode()
                      / 100
                  == 2,
          Map.of());
    };
  }

  @Bean
  HealthIndicator dynamoDb(DynamoDbClient db, AutobridgeProperties properties) {
    String table = properties.table("idempotency");
    var limits = limits(properties.health().timeout());
    return () ->
        check(
            () -> {
              db.getItem(
                  GetItemRequest.builder()
                      .tableName(table)
                      .key(Map.of("pk", AttributeValue.fromS(PROBE_KEY)))
                      .overrideConfiguration(limits)
                      .build());
              return true;
            },
            Map.of("table", table));
  }

  @Bean
  HealthIndicator s3Storage(S3Client s3, AutobridgeProperties properties) {
    var limits = limits(properties.health().timeout());
    return () ->
        check(
            () -> {
              s3.listObjectsV2(
                  ListObjectsV2Request.builder()
                      .bucket(properties.bucket())
                      .prefix("profiles/")
                      .maxKeys(1)
                      .overrideConfiguration(limits)
                      .build());
              return true;
            },
            Map.of());
  }

  private static AwsRequestOverrideConfiguration limits(Duration timeout) {
    return AwsRequestOverrideConfiguration.builder()
        .apiCallTimeout(timeout)
        .apiCallAttemptTimeout(timeout)
        .build();
  }

  /** 확인이 true면 UP, false · 예외면 DOWN (예외 종류만 세부에 남긴다 — 주소 · 계정 정보는 내보내지 않음). */
  static Health check(Callable<Boolean> probe, Map<String, String> details) {
    try {
      var health = Boolean.TRUE.equals(probe.call()) ? Health.up() : Health.down();
      return health.withDetails(details).build();
    } catch (Exception error) {
      if (error instanceof InterruptedException) Thread.currentThread().interrupt();
      return Health.down().withDetail("error", error.getClass().getSimpleName()).build();
    }
  }
}
