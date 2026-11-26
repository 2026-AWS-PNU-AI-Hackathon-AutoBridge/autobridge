package io.autobridge.api.upload;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.autobridge.api.aws.S3Keys;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.Ids;
import io.autobridge.api.config.AutobridgeProperties;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.PutObjectPresignRequest;

/** 업로드 주소 발급(A1)과 올린 원본 확인(A2 · A3 · A4). */
@Service
public class UploadService {
  static final long MAX_SIZE = 31_457_280L; // 30MB
  static final Duration URL_TTL = Duration.ofMinutes(10);
  static final String KEY_PATTERN = "doc_[0-9A-HJKMNP-TV-Z]{26}";

  /** 받는 Content-Type → 저장 확장자. */
  private static final Map<String, String> TYPES =
      Map.of(
          "application/pdf", "pdf",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx",
          "text/csv", "csv",
          "audio/webm", "webm");

  private static final List<String> DOCUMENTS = List.of("pdf", "xlsx", "csv");
  private static final List<String> AUDIO = List.of("webm");
  private final S3Presigner presigner;
  private final S3Client s3;
  private final String bucket;

  public UploadService(S3Presigner presigner, S3Client s3, AutobridgeProperties properties) {
    this.presigner = presigner;
    this.s3 = s3;
    this.bucket = properties.bucket();
  }

  /** A1 요청 (계약 UploadRequest). */
  public record UploadRequest(
      @NotBlank @Size(max = 255) String fileName,
      @NotNull String contentType,
      @NotNull Long size) {}

  /** A1 응답 (계약 UploadTicket). 브라우저가 headers를 그대로 붙여 PUT한다. */
  public record UploadTicket(
      String docKey, String uploadUrl, String method, Headers headers, String expiresAt) {}

  public record Headers(@JsonProperty("Content-Type") String contentType) {}

  public UploadTicket ticket(UploadRequest body) {
    if (!TYPES.containsKey(body.contentType()) || body.size() < 1 || body.size() > MAX_SIZE)
      throw ApiException.invalid("fileName, contentType, size를 확인하세요. 최대 30MB입니다.");
    String docKey = Ids.next("doc_");
    var put =
        PutObjectRequest.builder()
            .bucket(bucket)
            .key(S3Keys.upload(docKey, TYPES.get(body.contentType())))
            .contentType(body.contentType())
            .contentLength(body.size())
            .build();
    var url =
        presigner
            .presignPutObject(
                PutObjectPresignRequest.builder()
                    .signatureDuration(URL_TTL)
                    .putObjectRequest(put)
                    .build())
            .url()
            .toString();
    return new UploadTicket(
        docKey,
        url,
        "PUT",
        new Headers(body.contentType()),
        Instant.now().plus(URL_TTL).toString());
  }

  /**
   * 올린 원본의 키. ListObjectsV2 한 번으로 확장자를 찾는다 — 없는 키의 HeadObject는 ListBucket 권한이 없으면 403이라 404와 구분할 수
   * 없다. 서명에 크기를 넣었지만 쓰기 전에 한 번 더 확인한다.
   */
  public String requireUploaded(String docKey, boolean audio) {
    if (docKey == null || !docKey.matches(KEY_PATTERN))
      throw ApiException.invalid("docKey 형식이 올바르지 않습니다.");
    String prefix = S3Keys.upload(docKey, "");
    var objects = S3Keys.list(s3, bucket, prefix, 10);
    for (String extension : audio ? AUDIO : DOCUMENTS) {
      var found = objects.stream().filter(o -> o.key().equals(prefix + extension)).findFirst();
      if (found.isEmpty()) continue;
      if (found.get().size() > MAX_SIZE) throw ApiException.invalid("파일은 최대 30MB입니다.");
      return found.get().key();
    }
    throw ApiException.notFound("업로드된 파일이 없습니다.");
  }
}
