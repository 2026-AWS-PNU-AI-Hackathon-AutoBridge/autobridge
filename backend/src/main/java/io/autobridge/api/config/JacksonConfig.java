package io.autobridge.api.config;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.jackson.autoconfigure.JsonMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.cfg.CoercionAction;
import tools.jackson.databind.cfg.CoercionInputShape;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.type.LogicalType;

/**
 * Jackson 3 하나만 쓴다. HTTP 본문 · 저장소 JSON · 멱등 해시가 Boot가 만든 같은 JsonMapper를 쓴다.
 *
 * <p>요청 본문은 계약 타입 그대로만 받는다. 글자 칸에 숫자 · 참거짓, 정수 칸에 소수 · 글자, 참거짓 칸에 숫자 · 글자를 넣으면 400이다(자동 변환 금지).
 * Map으로 받던 때의 {@code instanceof} 검사와 같은 규칙이다.
 */
@Configuration
@EnableConfigurationProperties(AutobridgeProperties.class)
public class JacksonConfig {
  @Bean
  JsonMapperBuilderCustomizer strictScalars() {
    return JacksonConfig::strict;
  }

  /** Spring 밖(시험)에서 쓰는 같은 규칙의 매퍼. */
  public static JsonMapper jsonMapper() {
    var builder = JsonMapper.builder();
    strict(builder);
    return builder.build();
  }

  static void strict(JsonMapper.Builder builder) {
    builder
        // 저장 항목 · AI 응답에는 record에 없는 칸이 있다 (Boot 기본값과 같게, 시험용 매퍼에도)
        .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
        .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
        .withCoercionConfig(
            LogicalType.Textual,
            config ->
                config
                    .setCoercion(CoercionInputShape.Integer, CoercionAction.Fail)
                    .setCoercion(CoercionInputShape.Float, CoercionAction.Fail)
                    .setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail))
        .withCoercionConfig(
            LogicalType.Integer,
            config ->
                config
                    .setCoercion(CoercionInputShape.String, CoercionAction.Fail)
                    .setCoercion(CoercionInputShape.Float, CoercionAction.Fail)
                    .setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail))
        .withCoercionConfig(
            LogicalType.Float,
            config ->
                config
                    .setCoercion(CoercionInputShape.String, CoercionAction.Fail)
                    .setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail))
        .withCoercionConfig(
            LogicalType.Boolean,
            config ->
                config
                    .setCoercion(CoercionInputShape.String, CoercionAction.Fail)
                    .setCoercion(CoercionInputShape.Integer, CoercionAction.Fail));
  }
}
