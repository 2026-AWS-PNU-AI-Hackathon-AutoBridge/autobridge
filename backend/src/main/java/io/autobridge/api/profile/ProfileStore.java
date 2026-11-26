package io.autobridge.api.profile;

import io.autobridge.api.aws.S3Keys;
import io.autobridge.api.config.AutobridgeProperties;
import java.util.Optional;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.S3Exception;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/** S3의 확정 프로파일 읽기. 없는 키(403 · 404 + 목록에도 없음)는 빈 값, 읽을 수 없는 JSON은 {@link Unreadable}. */
@Component
public class ProfileStore {
  private final S3Client s3;
  private final JsonMapper json;
  private final String bucket;

  public ProfileStore(S3Client s3, JsonMapper json, AutobridgeProperties properties) {
    this.s3 = s3;
    this.json = json;
    this.bucket = properties.bucket();
  }

  /** 프로파일 파일이 ProfileDoc 모양이 아니다. 부르는 쪽이 상황에 맞는 오류로 바꾼다. */
  public static class Unreadable extends RuntimeException {
    Unreadable(String key, Throwable cause) {
      super("Profile is unreadable: " + key, cause);
    }
  }

  public Optional<ProfileDoc> read(String key) {
    byte[] bytes;
    try {
      bytes =
          s3.getObjectAsBytes(GetObjectRequest.builder().bucket(bucket).key(key).build())
              .asByteArray();
    } catch (S3Exception error) {
      if (S3Keys.missing(s3, bucket, key, error)) return Optional.empty();
      throw error;
    }
    try {
      return Optional.of(json.readValue(bytes, ProfileDoc.class));
    } catch (JacksonException broken) {
      throw new Unreadable(key, broken);
    }
  }

  public Optional<ProfileDoc> read(String profileId, int version) {
    return read(S3Keys.profile(profileId, version));
  }
}
