package io.autobridge.api;

import static org.junit.jupiter.api.Assertions.assertEquals;

import io.autobridge.api.approval.ApprovalService;
import io.autobridge.api.chat.ChatService;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.control.ControlTypes;
import io.autobridge.api.device.DeviceRequests;
import io.autobridge.api.device.Twin;
import io.autobridge.api.diagnosis.DiagnosisService;
import io.autobridge.api.interpret.InterpretController;
import io.autobridge.api.job.JobTypes;
import io.autobridge.api.registry.RegistryService;
import io.autobridge.api.review.ReviewService;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestValidation;
import io.autobridge.api.testrun.FaultTestService;
import io.autobridge.api.upload.UploadService;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

/**
 * 손으로 쓴 요청 record가 계약과 맞는지: 본문이 있는 operation마다 record가 있고, 계약 예시 요청이 그 record로 읽혀 검증을 통과한다. 오류 code
 * enum이 계약 Problem.code enum과 같은지도 본다.
 */
@Tag("contract")
class RequestTypesContractTest {
  static final Map<String, Class<?>> REQUESTS =
      Map.ofEntries(
          Map.entry("A1", UploadService.UploadRequest.class),
          Map.entry("A2", InterpretController.InterpretRequest.class),
          Map.entry("A3", InterpretController.VoiceRequest.class),
          Map.entry("A4", JobTypes.Create.class),
          Map.entry("B2", ReviewService.ReviewRequest.class),
          Map.entry("B3", ApprovalService.ApproveRequest.class),
          Map.entry("C4", Twin.Update.class),
          Map.entry("C5", FaultTestService.FaultRequest.class),
          Map.entry("C6", DeviceRequests.LocationUpdate.class),
          Map.entry("E1", ChatService.ChatRequest.class),
          Map.entry("E4", ControlTypes.DecisionRequest.class),
          Map.entry("E6", DiagnosisService.DiagnosisRequest.class),
          Map.entry("E7", DeviceRequests.AlarmAckRequest.class),
          Map.entry("F3", RegistryService.IdentifyRequest.class),
          Map.entry("F4", RegistryService.DeviceCreate.class));

  @Test
  void everyRequestBodyHasARecordAndExamplesParse() throws Exception {
    var spec = Contracts.publicSpec();
    var withBody = new TreeSet<String>();
    spec.path("paths")
        .properties()
        .forEach(path ->
            path.getValue()
                .properties()
                .forEach(method -> {
                  if (method.getValue().has("requestBody")
                      && method.getValue().at("/requestBody/content/application~1json").isObject())
                    withBody.add(method.getValue().path("operationId").asText());
                }));
    assertEquals(new TreeSet<>(REQUESTS.keySet()), withBody);
    for (var entry : REQUESTS.entrySet()) {
      var example = Contracts.example(entry.getKey(), "request");
      var request = TestJson.parse(example.toString(), entry.getValue());
      assertEquals(Set.of(), TestValidation.invalid(request), entry.getKey());
    }
  }

  @Test
  void errorCodesMatchProblemCodeEnum() throws Exception {
    var codes = new HashSet<String>();
    Contracts.publicSpec()
        .at("/components/schemas/Problem/properties/code/enum")
        .forEach(code -> codes.add(code.asText()));
    assertEquals(
        codes, Arrays.stream(ErrorCode.values()).map(Enum::name).collect(Collectors.toSet()));
  }
}
