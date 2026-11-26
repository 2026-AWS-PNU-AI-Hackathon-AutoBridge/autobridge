package io.autobridge.api.support;

import io.autobridge.api.config.AutobridgeProperties;
import java.time.Duration;
import java.util.Set;

/** 시험용 설정 — 버킷 bucket · 사이트 main · 테이블 접두사 autobridge_ · 가상 미터 없음 · IoT 끝점 없음(메모리 Shadow). */
public final class TestProps {
  private TestProps() {}

  public static AutobridgeProperties props() {
    return build(Set.of(), "", "", "", "");
  }

  /** 가상 미터 설비 (쉼표 목록 그대로 — "*"는 모두). */
  public static AutobridgeProperties meters(String... deviceIds) {
    return build(Set.of(deviceIds), "", "", "", "");
  }

  /** IoT Core 모드 (Thing · Shadow를 IoT로). */
  public static AutobridgeProperties iotCore() {
    return build(Set.of(), "example-ats.iot.ap-northeast-2.amazonaws.com", "", "", "");
  }

  /** 게이트웨이 Shadow 모드. */
  public static AutobridgeProperties gateway(String edgeUrl, String token) {
    return build(Set.of(), "", edgeUrl, token, "");
  }

  /** Step Functions로 파이프라인을 시작하는 운영 모드. */
  public static AutobridgeProperties pipeline(String arn) {
    return build(Set.of(), "", "", "", arn);
  }

  private static AutobridgeProperties build(
      Set<String> meters, String iot, String edge, String token, String sfn) {
    return new AutobridgeProperties(
        "dev",
        "local-dev-session-key-at-least-32-characters",
        "",
        "",
        "",
        "http://localhost:3000",
        "",
        "bucket",
        "autobridge_",
        "",
        "",
        "",
        sfn,
        "http://localhost:1",
        token,
        "main",
        iot,
        edge,
        meters,
        new AutobridgeProperties.RateLimit(false, 30, 5, 100, 10),
        new AutobridgeProperties.Health(Duration.ofSeconds(2)));
  }
}
