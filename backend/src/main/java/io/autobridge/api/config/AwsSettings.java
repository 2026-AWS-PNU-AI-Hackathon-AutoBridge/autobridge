package io.autobridge.api.config;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/**
 * aws 프로필의 필수 설정. 하나라도 비면 기동을 실패시킨다 — 비어 있으면 코드가 조용히 로컬 경로(메모리 Shadow · ai-api 로컬 파이프라인 · 개발용 키)로
 * 가기 때문이다.
 */
@Validated
@ConfigurationProperties("autobridge")
public record AwsSettings(
    @Pattern(regexp = "google", message = "aws에서는 google 인증만 쓴다") String authMode,
    @NotBlank @Size(min = 32) String sessionKey,
    @NotBlank String bucket,
    @NotBlank String sfnPipelineArn,
    @NotBlank String iotDataEndpoint,
    @NotBlank String internalToken,
    @NotBlank String aiApiUrl,
    @NotBlank String edgeSecret,
    @NotBlank @Pattern(regexp = "https://.+") String publicUrl,
    @Pattern(regexp = "[^*]*", message = "운영에서는 가상 미터 설비를 명시한다 (* 금지)") String meterDevices,
    @Pattern(regexp = "", message = "aws에서는 기본 끝점을 쓴다") String dynamodbEndpoint,
    @Pattern(regexp = "", message = "aws에서는 기본 끝점을 쓴다") String s3Endpoint,
    @Pattern(regexp = "", message = "s3-public-endpoint는 로컬 전용이다 (고정 자격 증명으로 서명)")
        String s3PublicEndpoint) {}
