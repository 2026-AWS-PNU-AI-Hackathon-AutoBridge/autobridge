package io.autobridge.api.review;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.job.JobRepository;
import io.autobridge.api.job.JobTypes.Job;
import io.autobridge.api.review.ReviewService.Decision;
import io.autobridge.api.review.ReviewService.ReviewRequest;
import io.autobridge.api.support.FakeS3;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.support.TestValidation;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;

class ReviewServiceTest {
  final JobRepository repository = Mockito.mock(JobRepository.class);
  // 쪽 그림이 있는 버킷
  final FakeS3 s3 =
      new FakeS3().with("pages/doc_1/p1.png", new byte[1]).with("pages/doc_1/p2.png", new byte[1]);

  ReviewService service(S3Presigner presigner) {
    return new ReviewService(repository, presigner, s3.client, TestProps.props());
  }

  static Job job(String doc) {
    return TestJson.read(
        "{'jobId': 'job_123', 'type': 'integration', 'status': 'review'"
            + (doc == null ? "" : ", 'doc': " + doc)
            + "}",
        Job.class);
  }

  @Test
  void rejectsEditWithoutChangesBeforeWriting() {
    var service = service(Mockito.mock(S3Presigner.class));
    assertThrows(
        ApiException.class,
        () -> service.review("job_123", new ReviewRequest("point_123", Decision.EDIT, null, null)));
    assertThrows(
        ApiException.class,
        () ->
            service.review(
                "job_123",
                new ReviewRequest("point_123", Decision.EDIT, TestJson.tree("{}"), null)));
    Mockito.verifyNoInteractions(repository);
  }

  @Test
  void reviewStoresOkOrEdited() {
    var service = service(Mockito.mock(S3Presigner.class));
    var changes = TestJson.tree("{'unit': 'kWh'}");
    Mockito.when(repository.review("job_123", "p", "edited", "메모", changes)).thenReturn(4);
    assertEquals(
        4,
        service
            .review("job_123", new ReviewRequest("p", Decision.EDIT, changes, "메모"))
            .reviewLeft());
    service.review("job_123", new ReviewRequest("p", Decision.OK, null, null));
    Mockito.verify(repository).review("job_123", "p", "ok", null, null);
  }

  @Test
  void reviewRequestIsValidated() {
    assertEquals(
        Set.of("pointId", "decision"),
        TestValidation.invalid(new ReviewRequest(" ", null, null, null)));
    assertThrows(
        JacksonException.class,
        () -> TestJson.read("{'pointId': 'p', 'decision': 'skip'}", ReviewRequest.class));
    assertEquals(
        Decision.EDIT,
        TestJson.read("{'pointId': 'p', 'decision': 'edit'}", ReviewRequest.class).decision());
  }

  @Test
  void evidenceWithoutStoredKeySignsPagePathFromDocKey() {
    Mockito.when(repository.get("job_123")).thenReturn(job("{'docKey': 'doc_1'}"));
    Mockito.when(repository.getPoint("job_123", "point_123"))
        .thenReturn(TestJson.tree("{'evidence': {'page': 2, 'text': 'Meter'}}"));

    var result = service(presigner()).evidence("job_123", "point_123");

    assertEquals(2, result.page().intValue());
    assertTrue(result.pageImageUrl().contains("/pages/doc_1/p2.png?"));
  }

  @Test
  void evidenceWithoutAnyImageKeyHasNoImage() {
    Mockito.when(repository.get("job_123")).thenReturn(job(null));
    Mockito.when(repository.getPoint("job_123", "point_123"))
        .thenReturn(TestJson.tree("{'evidence': {'text': 'Meter'}}"));
    var presigner = Mockito.mock(S3Presigner.class);

    var result = service(presigner).evidence("job_123", "point_123");

    assertNull(result.pageImageUrl());
    assertNull(result.sheet());
    assertEquals("Meter", result.text().asString());
    Mockito.verifyNoInteractions(presigner);
  }

  /** ai store/dynamodb.py가 저장하는 모양: codeRead · aiRead = TableRow 객체(camelCase, 빈 칸 null). */
  static JsonNode aiStoredPoint() {
    return TestJson.tree(
        "{'evidence': {'page': 1, 'row': 36, 'text': '30033 32 4 순방향유효전력량'},"
            + " 'pageImageKey': 'pages/doc_1/p1.png',"
            + " 'codeRead': {'page': 1, 'row': 36, 'register': '30033', 'address': '32',"
            + " 'name': '순방향유효전력량', 'unit': 'Wh', 'format': 'F004', 'note': null},"
            + " 'aiRead': null, 'textractRead': null}");
  }

  @Test
  void evidenceTurnsStoredReadsIntoTextAndChecksImage() {
    Mockito.when(repository.get("job_123")).thenReturn(job("{'docKey': 'doc_1'}"));
    Mockito.when(repository.getPoint("job_123", "energy_active_import"))
        .thenReturn(aiStoredPoint());

    var result = service(presigner()).evidence("job_123", "energy_active_import");

    assertEquals("30033 · 32 · 순방향유효전력량 · Wh · F004", result.codeRead());
    assertEquals("", result.aiRead());
    assertEquals(
        "30033 + 30531 (Giga)",
        ReviewService.read(TestJson.tree("'30033 + 30531 (Giga)'".replace('\'', '"'))));
    assertEquals(
        "1101 · 2.5", ReviewService.read(TestJson.tree("{'register': 1101, 'range': 2.50}")));
    Mockito.verify(s3.client)
        .listObjectsV2(
            ListObjectsV2Request.builder()
                .bucket("bucket")
                .prefix("pages/doc_1/p1.png")
                .maxKeys(1)
                .build());
  }

  @Test
  void excelEvidenceShowsSheetAndRowInsteadOfPageImage() {
    Mockito.when(repository.get("job_xlsx"))
        .thenReturn(job("{'docKey': 'doc_x', 'fileName': 'map.xlsx'}"));
    Mockito.when(repository.getPoint("job_xlsx", "volt_avg"))
        .thenReturn(
            TestJson.tree(
                "{'evidence': {'page': 1, 'row': 12, 'text': '30001 0 4 평균 전압'}, 'sheet': 'Modbus Map'}"));
    Mockito.when(repository.getPoint("job_xlsx", "curr_avg"))
        .thenReturn(TestJson.tree("{'evidence': {'page': 2, 'row': 3, 'text': '30003'}}"));
    var presigner = Mockito.mock(S3Presigner.class);
    var service = service(presigner);

    var result = service.evidence("job_xlsx", "volt_avg");

    assertNull(result.pageImageUrl());
    assertEquals("Modbus Map", result.sheet());
    assertEquals(12, result.row().intValue());
    assertEquals("시트 2", service.evidence("job_xlsx", "curr_avg").sheet());
    Mockito.verifyNoInteractions(presigner, s3.client);
  }

  static S3Presigner presigner() {
    return S3Presigner.builder()
        .region(Region.AP_NORTHEAST_2)
        .credentialsProvider(
            StaticCredentialsProvider.create(AwsBasicCredentials.create("test", "test")))
        .build();
  }
}
