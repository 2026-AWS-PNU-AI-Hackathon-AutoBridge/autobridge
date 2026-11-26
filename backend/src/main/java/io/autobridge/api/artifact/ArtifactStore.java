package io.autobridge.api.artifact;

import com.fasterxml.jackson.annotation.JsonValue;
import io.autobridge.api.artifact.export.BacnetCsvWriter;
import io.autobridge.api.artifact.export.PointsCsvWriter;
import io.autobridge.api.artifact.export.SpecPdfWriter;
import io.autobridge.api.aws.S3Keys;
import io.autobridge.api.config.AutobridgeProperties;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Locale;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;

/**
 * 산출물 4종 (docs/backend/artifacts.md): backend가 쓰는 points.csv · bacnet_objects.csv ·
 * integration_spec.pdf와 AI(I4)가 쓰는 profile.json. 파일은 확정 판 폴더 {@code profiles/{id}/v{n}/artifacts/}에
 * 처음 한 번만 쓴다.
 */
@Component
public class ArtifactStore {
  static final Duration URL_TTL = Duration.ofMinutes(10);
  static final String POINTS_CSV = "points.csv";
  static final String BACNET_CSV = "bacnet_objects.csv";
  static final String SPEC_PDF = "integration_spec.pdf";
  private final S3Client s3;
  private final S3Presigner presigner;
  private final String bucket;
  private final PointsCsvWriter pointsCsv = new PointsCsvWriter();
  private final BacnetCsvWriter bacnetCsv = new BacnetCsvWriter();
  private final SpecPdfWriter specPdf = new SpecPdfWriter();

  public ArtifactStore(S3Client s3, S3Presigner presigner, AutobridgeProperties properties) {
    this.s3 = s3;
    this.presigner = presigner;
    this.bucket = properties.bucket();
  }

  /** 산출물 종류 (계약 ArtifactList.items[].kind). */
  public enum Kind {
    PROFILE_JSON,
    POINTS_CSV,
    BACNET_CSV,
    INTEGRATION_SPEC_PDF;

    @JsonValue
    public String value() {
      return name().toLowerCase(Locale.ROOT);
    }
  }

  /** 산출물 한 줄 — 다운로드 주소는 10분 동안 유효하고, 받을 때 파일 이름이 fileName이 된다. */
  public record Item(Kind kind, String fileName, String url) {}

  /** B3 — 확정 판의 산출물 3종을 쓴다 (이미 있으면 그대로 둔다). */
  public void write(String profileId, int version, SpecPdfWriter.Spec spec) {
    String prefix = S3Keys.artifacts(profileId, version);
    String deviceName = String.valueOf(spec.device().name());
    put(prefix + POINTS_CSV, "text/csv; charset=utf-8", pointsCsv.write(spec.profile()));
    put(
        prefix + BACNET_CSV,
        "text/csv; charset=utf-8",
        bacnetCsv.write(spec.profile(), deviceName));
    put(prefix + SPEC_PDF, "application/pdf", specPdf.write(spec));
  }

  /** B4 — 판의 산출물 4종 주소. profileKey는 I4가 돌려준 profile.json 키. */
  public java.util.List<Item> list(
      String profileId, int version, String profileKey, String deviceName) {
    String prefix = S3Keys.artifacts(profileId, version);
    return java.util.List.of(
        item(Kind.PROFILE_JSON, "profile.json", profileKey),
        item(Kind.POINTS_CSV, POINTS_CSV, prefix + POINTS_CSV),
        item(Kind.BACNET_CSV, BACNET_CSV, prefix + BACNET_CSV),
        item(Kind.INTEGRATION_SPEC_PDF, "연동설정서_" + deviceName + ".pdf", prefix + SPEC_PDF));
  }

  private Item item(Kind kind, String fileName, String key) {
    String encoded = URLEncoder.encode(fileName, StandardCharsets.UTF_8).replace("+", "%20");
    String url =
        presigner
            .presignGetObject(
                GetObjectPresignRequest.builder()
                    .signatureDuration(URL_TTL)
                    .getObjectRequest(
                        GetObjectRequest.builder()
                            .bucket(bucket)
                            .key(key)
                            .responseContentDisposition("attachment; filename*=UTF-8''" + encoded)
                            .build())
                    .build())
            .url()
            .toString();
    return new Item(kind, fileName, url);
  }

  /** 처음만 쓴다(If-None-Match: *). 이미 있으면(412 · 동시 쓰기 409) 확정된 파일을 그대로 둔다. */
  private void put(String key, String contentType, byte[] body) {
    try {
      s3.putObject(
          PutObjectRequest.builder()
              .bucket(bucket)
              .key(key)
              .contentType(contentType)
              .ifNoneMatch("*")
              .build(),
          RequestBody.fromBytes(body));
    } catch (S3Exception error) {
      if (error.statusCode() != 412 && error.statusCode() != 409) throw error;
    }
  }
}
