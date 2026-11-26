package io.autobridge.api.diagnosis;

import tools.jackson.databind.JsonNode;

/**
 * autobridge_diagnoses 항목 (운영 Agent 진단 · 코드 진단). chartKey는 그래프 그림의 S3 키. 예전 리포트 · 코드 진단에는 causes ·
 * recommendations가 없을 수 있다.
 */
public record DiagnosisReport(
    String deviceId,
    String createdAt,
    JsonNode alarms,
    String finding,
    String chartKey,
    JsonNode evidence,
    String suggestedRequestId,
    JsonNode causes,
    JsonNode recommendations) {}
