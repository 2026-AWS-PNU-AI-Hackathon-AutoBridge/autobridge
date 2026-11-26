package io.autobridge.api.interpret;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.autobridge.api.ai.AiApiClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestValidation;
import io.autobridge.api.upload.UploadService;
import java.time.Duration;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

class InterpretControllerTest {
  final UploadService uploads = Mockito.mock(UploadService.class);
  final AiApiClient ai = Mockito.mock(AiApiClient.class);
  final InterpretController controller = new InterpretController(uploads, ai);
  static final String DOC = "doc_01ARZ3NDEKTSV4RRFFQ69G5FAV";

  @Test
  void checksDocumentBeforeInterpretation() {
    var body = new InterpretController.InterpretRequest(DOC, "전압 읽기");
    Mockito.when(ai.post("/v1/interpret", body, Duration.ofSeconds(22)))
        .thenReturn(TestJson.tree("{'ok': true}"));

    assertEquals(true, controller.interpret(body).path("ok").asBoolean());
    var order = Mockito.inOrder(uploads, ai);
    order.verify(uploads).requireUploaded(DOC, false);
    order.verify(ai).post("/v1/interpret", body, Duration.ofSeconds(22));
    // I1에는 계약 칸(docKey · request)만 보낸다
    assertEquals(
        TestJson.tree("{'docKey': '" + DOC + "', 'request': '전압 읽기'}"), TestJson.tree(body));
  }

  @Test
  void missingUploadStopsBeforeAi() {
    var body = new InterpretController.InterpretRequest(DOC, "전압");
    Mockito.when(uploads.requireUploaded(DOC, false)).thenThrow(ApiException.notFound("없음"));
    assertThrows(ApiException.class, () -> controller.interpret(body));
    Mockito.verifyNoInteractions(ai);
  }

  @Test
  void requestTextIsLimited() {
    assertEquals(
        Set.of("request"),
        TestValidation.invalid(new InterpretController.InterpretRequest(DOC, "가".repeat(2001))));
    assertEquals(
        Set.of("request"),
        TestValidation.invalid(new InterpretController.InterpretRequest(DOC, null)));
  }

  @Test
  void checksAudioBeforeTranscription() {
    var body = new InterpretController.VoiceRequest(DOC);
    Mockito.when(ai.post("/v1/transcribe", body, Duration.ofSeconds(22)))
        .thenReturn(TestJson.tree("{'text': 'sample'}"));

    assertEquals("sample", controller.voice(body).path("text").asString());
    Mockito.verify(uploads).requireUploaded(DOC, true);
  }
}
