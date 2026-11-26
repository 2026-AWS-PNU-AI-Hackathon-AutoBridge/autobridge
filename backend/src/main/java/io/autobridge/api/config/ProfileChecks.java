package io.autobridge.api.config;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;

/** 프로필별 시작 검사. */
public final class ProfileChecks {
  private ProfileChecks() {}

  @Configuration
  @Profile("aws")
  @EnableConfigurationProperties(AwsSettings.class)
  static class Aws {}

  /** local 프로필은 개발용 로그인 · 고정 키를 연다 — ECS 안에서 켜졌으면 바로 멈춘다. */
  @Configuration
  @Profile("local")
  static class Local {
    Local(Environment env) {
      if (env.getProperty("ECS_CONTAINER_METADATA_URI_V4") != null
          || env.getProperty("AWS_EXECUTION_ENV", "").startsWith("AWS_ECS"))
        throw new IllegalStateException("local 프로필은 ECS에서 켤 수 없습니다 (SPRING_PROFILES_ACTIVE=aws)");
    }
  }
}
