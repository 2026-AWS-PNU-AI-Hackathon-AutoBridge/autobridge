package io.autobridge.api.aws;

import io.autobridge.api.config.AutobridgeProperties;
import java.net.URI;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.awscore.client.builder.AwsClientBuilder;
import software.amazon.awssdk.awscore.client.builder.AwsSyncClientBuilder;
import software.amazon.awssdk.core.client.config.ClientOverrideConfiguration;
import software.amazon.awssdk.http.SdkHttpClient;
import software.amazon.awssdk.http.apache.ApacheHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.iot.IotClient;
import software.amazon.awssdk.services.iotdataplane.IotDataPlaneClient;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.sfn.SfnClient;

/**
 * AWS SDK 클라이언트. 모든 호출에 시간 한도를 둔다 — 기본값(소켓 30초 × 재시도)이면 AWS 지연 때 요청 스레드가 1분 넘게 묶이고 CloudFront 원본
 * 한도(60초)를 넘겨 화면이 504를 본다. 재시도는 SDK 기본(standard)대로 둔다.
 */
@Configuration
public class AwsClients {
  static final Duration CONNECT = Duration.ofSeconds(2);
  static final Duration SOCKET = Duration.ofSeconds(5);
  static final Duration ATTEMPT = Duration.ofSeconds(5);
  static final Duration CALL = Duration.ofSeconds(15);

  private static final ClientOverrideConfiguration TIMEOUTS =
      ClientOverrideConfiguration.builder()
          .apiCallTimeout(CALL)
          .apiCallAttemptTimeout(ATTEMPT)
          .build();

  @Bean(destroyMethod = "close")
  SdkHttpClient awsHttpClient() {
    return ApacheHttpClient.builder()
        .connectionTimeout(CONNECT)
        .socketTimeout(SOCKET)
        .maxConnections(100)
        .build();
  }

  @Bean
  DynamoDbClient dynamo(
      SdkHttpClient http,
      @Value("${aws.region:ap-northeast-2}") String region,
      AutobridgeProperties properties) {
    String endpoint = properties.dynamodbEndpoint();
    var builder = common(DynamoDbClient.builder(), http, region);
    if (!endpoint.isBlank()) local(builder, endpoint);
    return builder.build();
  }

  @Bean
  S3Client s3(
      SdkHttpClient http,
      @Value("${aws.region:ap-northeast-2}") String region,
      AutobridgeProperties properties) {
    String endpoint = properties.s3Endpoint();
    var builder = common(S3Client.builder(), http, region);
    if (!endpoint.isBlank())
      local(builder, endpoint)
          .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build());
    return builder.build();
  }

  @Bean
  S3Presigner presigner(
      @Value("${aws.region:ap-northeast-2}") String region, AutobridgeProperties properties) {
    // 로컬 전용: 브라우저가 닿는 저장소 주소에 고정 자격 증명으로 서명한다 (aws 프로필에서는 비어 있어야 한다 — AwsSettings)
    String endpoint = properties.s3PublicEndpoint();
    var builder = S3Presigner.builder().region(Region.of(region));
    if (!endpoint.isBlank())
      builder
          .endpointOverride(URI.create(endpoint))
          .credentialsProvider(
              StaticCredentialsProvider.create(AwsBasicCredentials.create("local", "local")))
          .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build());
    return builder.build();
  }

  @Bean
  SfnClient stepFunctions(
      SdkHttpClient http, @Value("${aws.region:ap-northeast-2}") String region) {
    return common(SfnClient.builder(), http, region).build();
  }

  /** IoT 데이터 평면 (named Shadow). 끝점이 비면 ShadowClient가 이 Bean을 쓰지 않는다. */
  @Bean
  IotDataPlaneClient iotData(
      SdkHttpClient http,
      @Value("${aws.region:ap-northeast-2}") String region,
      AutobridgeProperties properties) {
    String endpoint = properties.iotDataEndpoint();
    var builder = common(IotDataPlaneClient.builder(), http, region);
    if (!endpoint.isBlank())
      builder.endpointOverride(
          URI.create(endpoint.startsWith("https://") ? endpoint : "https://" + endpoint));
    return builder.build();
  }

  /** IoT 제어 평면 (CreateThing — B3 · F4). */
  @Bean
  IotClient iot(SdkHttpClient http, @Value("${aws.region:ap-northeast-2}") String region) {
    return common(IotClient.builder(), http, region).build();
  }

  private static <B extends AwsSyncClientBuilder<B, ?> & AwsClientBuilder<B, ?>> B common(
      B builder, SdkHttpClient http, String region) {
    return builder.httpClient(http).region(Region.of(region)).overrideConfiguration(TIMEOUTS);
  }

  /** 로컬 저장소(DynamoDB Local · SeaweedFS) — 고정 자격 증명. */
  private static <B extends AwsClientBuilder<B, ?>> B local(B builder, String endpoint) {
    return builder
        .endpointOverride(URI.create(endpoint))
        .credentialsProvider(
            StaticCredentialsProvider.create(AwsBasicCredentials.create("local", "local")));
  }
}
