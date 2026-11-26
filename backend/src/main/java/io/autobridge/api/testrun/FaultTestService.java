package io.autobridge.api.testrun;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import io.autobridge.api.aws.S3Keys;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.Ids;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.device.DeviceRepository;
import io.autobridge.api.job.JobLauncher;
import io.autobridge.api.job.JobTypes;
import io.autobridge.api.job.JobTypes.Accepted;
import io.autobridge.api.job.JobTypes.NewJob;
import io.autobridge.api.job.JobTypes.Type;
import io.autobridge.api.job.PipelineStarter;
import jakarta.validation.constraints.NotNull;
import java.util.Locale;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.CopyObjectRequest;
import software.amazon.awssdk.services.s3.model.S3Exception;

/**
 * 고장 주입 시험 (C5) — 확정 프로파일로 가상 미터에 고장 하나를 넣고 파이프라인을 twin_test부터 돌린다(작업 type=fault_test). 수리 단계가 프로파일
 * 사본을 고쳐 쓰므로 확정 파일을 작업 사본(draftKey)으로 복사해 시험한다.
 */
@Service
public class FaultTestService {
  private final DeviceRepository devices;
  private final JobLauncher launcher;
  private final PipelineStarter pipeline;
  private final S3Client s3;
  private final String bucket;
  private final String site;

  public FaultTestService(
      DeviceRepository devices,
      JobLauncher launcher,
      PipelineStarter pipeline,
      S3Client s3,
      AutobridgeProperties properties) {
    this.devices = devices;
    this.launcher = launcher;
    this.pipeline = pipeline;
    this.s3 = s3;
    this.bucket = properties.bucket();
    this.site = properties.site();
  }

  /** 넣을 고장 (ai twin/faults와 같은 다섯 종류). */
  public enum FaultType {
    WORD_SWAP,
    ADDRESS_SHIFT,
    SCALE,
    GIGA_MISSING,
    TYPE_MISMATCH;

    @JsonValue
    public String value() {
      return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static FaultType of(String value) {
      for (var type : values()) if (type.value().equals(value)) return type;
      throw new IllegalArgumentException("Unknown fault type: " + value);
    }
  }

  /** C5 요청 (계약 FaultRequest). */
  public record FaultRequest(@NotNull FaultType type) {}

  /** 설비가 없으면 404, 확정 프로파일이 없으면 409. 202 + 작업 ID. */
  public Accepted start(String deviceId, FaultRequest body) {
    var device = devices.get(deviceId);
    if (!device.confirmed()) throw ApiException.conflict("Device has no confirmed profile");
    String jobId = Ids.next("job_");
    String draftKey = S3Keys.jobDraft(jobId);
    String sourceKey = S3Keys.profile(device.profileId(), device.profileVersion());
    try {
      s3.copyObject(
          CopyObjectRequest.builder()
              .sourceBucket(bucket)
              .sourceKey(sourceKey)
              .destinationBucket(bucket)
              .destinationKey(draftKey)
              .build());
    } catch (S3Exception error) {
      if (S3Keys.missing(s3, bucket, sourceKey, error))
        throw ApiException.conflict("Confirmed profile file is missing");
      throw error;
    }
    var fault = new JobTypes.Fault(body.type().value());
    var job =
        NewJob.task(
            jobId,
            site,
            Type.FAULT_TEST,
            null,
            JobTypes.Device.summary(device.name(), device.site(), device.floor(), deviceId),
            null,
            deviceId,
            fault,
            draftKey);
    return launcher.launch(
        job,
        () ->
            pipeline.start(
                new PipelineStarter.Input(jobId, PipelineStarter.Entry.TWIN_TEST, fault, deviceId)),
        "Pipeline could not start");
  }
}
