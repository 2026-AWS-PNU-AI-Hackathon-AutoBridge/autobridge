package io.autobridge.api.upload;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.support.TestProps;
import io.autobridge.api.support.TestValidation;
import java.net.URI;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

class UploadServiceTest {
  @Test
  void createsTenMinutePutTicketWithoutCallingS3() {
    try (var presigner =
        S3Presigner.builder()
            .region(Region.AP_NORTHEAST_2)
            .endpointOverride(URI.create("http://localhost:9000"))
            .credentialsProvider(
                StaticCredentialsProvider.create(AwsBasicCredentials.create("local", "local")))
            .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build())
            .build()) {
      var s3 = Mockito.mock(S3Client.class);
      var service = new UploadService(presigner, s3, bucket("autobridge-local"));
      var ticket =
          service.ticket(new UploadService.UploadRequest("manual.pdf", "application/pdf", 1024L));
      assertTrue(ticket.docKey().startsWith("doc_"));
      assertEquals("PUT", ticket.method());
      assertTrue(ticket.uploadUrl().contains("/autobridge-local/uploads/" + ticket.docKey()));
      assertEquals("application/pdf", ticket.headers().contentType());
      assertEquals(
          "application/pdf",
          io.autobridge.api.support.TestJson.tree(ticket).at("/headers/Content-Type").asString());
      Mockito.verifyNoInteractions(s3);
    }
  }

  @Test
  void rejectsOversizeAndInvalidKeysBeforeS3() {
    var s3 = Mockito.mock(S3Client.class);
    var service =
        new UploadService(Mockito.mock(S3Presigner.class), s3, bucket("autobridge-local"));
    assertThrows(
        ApiException.class,
        () ->
            service.ticket(
                new UploadService.UploadRequest("large.pdf", "application/pdf", 31_457_281L)));
    assertThrows(
        ApiException.class,
        () ->
            service.ticket(
                new UploadService.UploadRequest("a.exe", "application/x-msdownload", 10L)));
    assertThrows(
        ApiException.class,
        () -> service.ticket(new UploadService.UploadRequest("a.pdf", "application/pdf", 0L)));
    assertEquals(
        Set.of("fileName", "contentType", "size"),
        TestValidation.invalid(new UploadService.UploadRequest(" ", null, null)));
    assertEquals(
        Set.of("fileName"),
        TestValidation.invalid(new UploadService.UploadRequest("a".repeat(256), "text/csv", 1L)));
    assertThrows(ApiException.class, () -> service.requireUploaded("../secret", false));
    Mockito.verifyNoInteractions(s3);
  }

  private static S3Client bucketWith(String... objects) {
    var s3 = Mockito.mock(S3Client.class);
    Mockito.when(
            s3.listObjectsV2(
                Mockito.any(software.amazon.awssdk.services.s3.model.ListObjectsV2Request.class)))
        .thenReturn(
            software.amazon.awssdk.services.s3.model.ListObjectsV2Response.builder()
                .contents(
                    java.util.Arrays.stream(objects)
                        .map(entry ->
                            software.amazon.awssdk.services.s3.model.S3Object.builder()
                                .key(entry.split("=")[0])
                                .size(Long.parseLong(entry.split("=")[1]))
                                .build())
                        .toList())
                .build());
    return s3;
  }

  @Test
  void findsUploadedExtensionWithOneListCall() {
    String doc = "doc_01ARZ3NDEKTSV4RRFFQ69G5FAV";
    var s3 = bucketWith("uploads/" + doc + "/source.xlsx=2048");
    var service = new UploadService(Mockito.mock(S3Presigner.class), s3, TestProps.props());
    assertEquals("uploads/" + doc + "/source.xlsx", service.requireUploaded(doc, false));
    Mockito.verify(s3, Mockito.times(1))
        .listObjectsV2(
            Mockito.any(software.amazon.awssdk.services.s3.model.ListObjectsV2Request.class));
    // HeadObject는 ListBucket 권한이 없으면 없는 키에 403 — 쓰지 않는다
    Mockito.verify(s3, Mockito.never())
        .headObject(Mockito.any(software.amazon.awssdk.services.s3.model.HeadObjectRequest.class));
  }

  @Test
  void missingOrOversizeUploadIsRejected() {
    String doc = "doc_01ARZ3NDEKTSV4RRFFQ69G5FAV";
    var empty = new UploadService(Mockito.mock(S3Presigner.class), bucketWith(), TestProps.props());
    assertEquals(
        404,
        assertThrows(ApiException.class, () -> empty.requireUploaded(doc, false)).status().value());
    var large =
        new UploadService(
            Mockito.mock(S3Presigner.class),
            bucketWith("uploads/" + doc + "/source.pdf=" + (UploadService.MAX_SIZE + 1)),
            TestProps.props());
    assertEquals(
        400,
        assertThrows(ApiException.class, () -> large.requireUploaded(doc, false)).status().value());
  }

  @Test
  void accessDeniedOnExistingKeyIsNotTreatedAsMissing() {
    String key = "profiles/p/v1/profile.json";
    var s3 = bucketWith(key + "=10");
    var denied =
        (software.amazon.awssdk.services.s3.model.S3Exception)
            software.amazon.awssdk.services.s3.model.S3Exception.builder()
                .statusCode(403)
                .message("denied")
                .build();
    assertEquals(false, io.autobridge.api.aws.S3Keys.missing(s3, "bucket", key, denied));
    assertEquals(true, io.autobridge.api.aws.S3Keys.missing(bucketWith(), "bucket", key, denied));
  }

  private static AutobridgeProperties bucket(String name) {
    var base = TestProps.props();
    return new AutobridgeProperties(
        base.authMode(),
        base.sessionKey(),
        base.adminEmails(),
        base.allowedEmails(),
        base.allowedDomains(),
        base.publicUrl(),
        base.edgeSecret(),
        name,
        base.tablePrefix(),
        base.dynamodbEndpoint(),
        base.s3Endpoint(),
        base.s3PublicEndpoint(),
        base.sfnPipelineArn(),
        base.aiApiUrl(),
        base.internalToken(),
        base.site(),
        base.iotDataEndpoint(),
        base.edgeUrl(),
        base.meterDevices(),
        base.rateLimit(),
        base.health());
  }
}
