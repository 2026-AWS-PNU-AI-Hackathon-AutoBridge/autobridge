package io.autobridge.api.aws;

import java.util.List;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.model.S3Object;

/**
 * S3 키 규칙과 "객체가 있는가" 확인.
 *
 * <p>확인은 ListObjectsV2로 한다. S3는 없는 키의 GetObject · HeadObject에 ListBucket 권한이 없으면 404가 아니라 403을 주므로,
 * 403을 "없음"으로 읽으면 진짜 권한 오류를 숨기고 404만 보면 AWS에서 "없음"을 놓친다. backend 역할의 ListBucket은 uploads/ · pages/
 * · profiles/ · jobs/ 접두사로만 허용된다(infra backend.ts).
 */
public final class S3Keys {
  private S3Keys() {}

  /** 확정 프로파일 {@code profiles/{id}/v{n}/profile.json} (ai store.registry와 같은 규칙). */
  public static String profile(String profileId, int version) {
    return "profiles/" + profileId + "/v" + version + "/profile.json";
  }

  /** 확정 프로파일 판의 산출물 폴더 {@code profiles/{id}/v{n}/artifacts/}. */
  public static String artifacts(String profileId, int version) {
    return "profiles/" + profileId + "/v" + version + "/artifacts/";
  }

  /** 올린 원본 {@code uploads/{docKey}/source.{확장자}}. */
  public static String upload(String docKey, String extension) {
    return "uploads/" + docKey + "/source." + extension;
  }

  /** 문서 쪽 그림 {@code pages/{docKey}/p{n}.png}. */
  public static String pageImage(String docKey, int page) {
    return "pages/" + docKey + "/p" + page + ".png";
  }

  /** 작업이 고쳐 쓰는 프로파일 사본 {@code jobs/{jobId}/profile.draft.json}. */
  public static String jobDraft(String jobId) {
    return "jobs/" + jobId + "/profile.draft.json";
  }

  /** prefix로 시작하는 객체 (최대 maxKeys개, 키 순서). */
  public static List<S3Object> list(S3Client s3, String bucket, String prefix, int maxKeys) {
    return s3.listObjectsV2(
            ListObjectsV2Request.builder().bucket(bucket).prefix(prefix).maxKeys(maxKeys).build())
        .contents();
  }

  public static boolean exists(S3Client s3, String bucket, String key) {
    return list(s3, bucket, key, 1).stream().anyMatch(object -> key.equals(object.key()));
  }

  /** GetObject 류가 403 · 404로 실패했을 때 그 키가 정말 없는지. 있으면(진짜 권한 · 기타 오류) false. */
  public static boolean missing(S3Client s3, String bucket, String key, S3Exception error) {
    int status = error.statusCode();
    return (status == 403 || status == 404) && !exists(s3, bucket, key);
  }
}
