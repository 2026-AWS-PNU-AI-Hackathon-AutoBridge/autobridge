package io.autobridge.api.review;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import io.autobridge.api.aws.S3Keys;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.job.JobRepository;
import io.autobridge.api.job.JobTypes.Job;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;
import tools.jackson.databind.JsonNode;

/** 포인트 근거(B1) · 검토 결과 저장(B2). */
@Service
public class ReviewService {
  /** AI가 job_points에 저장하는 두 번 읽기(TableRow) 칸 중 사람이 볼 칸, 이 순서로 " · " 연결. */
  static final List<String> READ_CELLS =
      List.of(
          "register",
          "address",
          "byte",
          "name",
          "range",
          "unit",
          "format",
          "access",
          "swap",
          "note");

  static final Duration URL_TTL = Duration.ofMinutes(10);
  private final JobRepository repository;
  private final S3Presigner presigner;
  private final S3Client s3;
  private final String bucket;

  public ReviewService(
      JobRepository repository,
      S3Presigner presigner,
      S3Client s3,
      AutobridgeProperties properties) {
    this.repository = repository;
    this.presigner = presigner;
    this.s3 = s3;
    this.bucket = properties.bucket();
  }

  /** 검토 결정 — ok(그대로), edit(changes로 고침). 저장값은 ok · edited. */
  public enum Decision {
    OK("ok"),
    EDIT("edited");

    private final String stored;

    Decision(String stored) {
      this.stored = stored;
    }

    @JsonValue
    public String value() {
      return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static Decision of(String value) {
      for (var decision : values()) if (decision.value().equals(value)) return decision;
      throw new IllegalArgumentException("decision must be ok or edit");
    }
  }

  /** B2 요청 (계약 ReviewRequest). changes = ReviewChanges, edit이면 필수. */
  public record ReviewRequest(
      @NotBlank String pointId, @NotNull Decision decision, JsonNode changes, String note) {}

  /** B2 응답. */
  public record ReviewResult(int reviewLeft) {}

  /** B1 응답 (계약 Evidence). */
  public record Evidence(
      String pointId,
      JsonNode page,
      JsonNode row,
      JsonNode text,
      String pageImageUrl,
      String sheet,
      String aiRead,
      String codeRead,
      JsonNode textractRead) {}

  public ReviewResult review(String jobId, ReviewRequest body) {
    var changes = body.changes() != null && body.changes().isObject() ? body.changes() : null;
    if (body.decision() == Decision.EDIT && (changes == null || changes.isEmpty()))
      throw ApiException.invalid("changes are required for edit");
    int left =
        repository.review(jobId, body.pointId(), body.decision().stored, body.note(), changes);
    return new ReviewResult(left);
  }

  public Evidence evidence(String jobId, String pointId) {
    var job = repository.get(jobId);
    var point = repository.getPoint(jobId, pointId);
    var source = point.path("evidence");
    // pageImageUrl: 저장된 키, 없으면 S3 경로 규칙 pages/{docKey}/p{n}.png. 쪽 그림이 없는 문서(Excel)이거나
    // 그림이 없으면 null — 화면은 그림 대신 sheet · row로 근거 셀 위치를 보여 준다
    boolean excel = excel(job);
    String imageKey =
        point.path("pageImageKey").isString() ? point.get("pageImageKey").stringValue() : null;
    if ((imageKey == null || imageKey.isBlank())
        && job.docKey() != null
        && source.path("page").isNumber())
      imageKey = S3Keys.pageImage(job.docKey(), source.get("page").intValue());
    String imageUrl = null;
    if (!excel && imageKey != null && !imageKey.isBlank() && S3Keys.exists(s3, bucket, imageKey))
      imageUrl =
          presigner
              .presignGetObject(
                  GetObjectPresignRequest.builder()
                      .signatureDuration(URL_TTL)
                      .getObjectRequest(
                          GetObjectRequest.builder().bucket(bucket).key(imageKey).build())
                      .build())
              .url()
              .toString();
    return new Evidence(
        pointId,
        source.get("page"),
        source.get("row"),
        source.get("text"),
        imageUrl,
        sheet(point, source, excel),
        read(point.get("aiRead")),
        read(point.get("codeRead")),
        point.get("textractRead"));
  }

  /** 문자열은 그대로, 저장된 TableRow 객체는 값이 있는 칸을 " · "로 이은 글, 없으면 빈 글. */
  static String read(JsonNode value) {
    if (value == null || value.isNull()) return "";
    if (!value.isObject()) return value.asString();
    var cells = new ArrayList<String>();
    for (var cell : READ_CELLS) {
      var text = value.get(cell);
      if (text == null || text.isNull()) continue;
      String shown = text.isNumber() ? text.decimalValue().toPlainString() : text.asString();
      if (!shown.isBlank()) cells.add(shown);
    }
    return String.join(" · ", cells);
  }

  /** Excel 문서인지 — 작업 문서 종류가 excel이거나 파일이 xlsx · xlsm · xls · csv. */
  private static boolean excel(Job job) {
    var doc = job.doc();
    if (doc == null || !doc.isObject()) return false;
    if ("excel".equals(doc.path("docType").asString(null))) return true;
    return doc.path("fileName").isString()
        && doc.get("fileName")
            .stringValue()
            .toLowerCase(Locale.ROOT)
            .matches(".*\\.(xlsx|xlsm|xls|csv)$");
  }

  /** 근거 시트 이름: AI가 저장한 sheet, Excel인데 없으면 "시트 {page}", PDF는 null. */
  private static String sheet(JsonNode point, JsonNode source, boolean excel) {
    var name = point.path("sheet");
    if (name.isString() && !name.stringValue().isBlank()) return name.stringValue();
    if (!excel) return null;
    return source.path("page").isNumber() ? "시트 " + source.get("page").intValue() : null;
  }
}
