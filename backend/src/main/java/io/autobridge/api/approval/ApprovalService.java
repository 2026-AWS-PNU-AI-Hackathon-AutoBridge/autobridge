package io.autobridge.api.approval;

import io.autobridge.api.ai.ProfileFinalizer;
import io.autobridge.api.artifact.ArtifactStore;
import io.autobridge.api.artifact.export.SpecPdfWriter;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.common.Ids;
import io.autobridge.api.device.Device;
import io.autobridge.api.device.DeviceProvisioner;
import io.autobridge.api.device.DeviceRepository;
import io.autobridge.api.job.JobRepository;
import io.autobridge.api.job.JobTypes.SiteCheck;
import io.autobridge.api.job.JobTypes.Status;
import io.autobridge.api.profile.ProfileDoc;
import io.autobridge.api.profile.ProfileStore;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

/**
 * 연동 작업 승인 (B3) → 현장 연결. 단계마다 다시 해도 같은 결과라 중간 실패 뒤 재시도로 이어진다.
 *
 * <ol>
 *   <li>작업이 review이고 남은 검토가 0 (job_points에서 다시 셈)
 *   <li>설비 ID는 처음 한 번만 정함 (동시 승인이면 먼저 정한 값을 다시 읽음)
 *   <li>I4 프로파일 확정 — 같은 jobId면 첫 결과
 *   <li>산출물 3종 (처음만 씀)
 *   <li>설비 등록 · IoT Thing · config Shadow desired
 *   <li>review → approved (+ 현장 확인 체크리스트)
 * </ol>
 */
@Service
public class ApprovalService {
  public static final int MAX_SITE_CHECKS = 50;
  static final String REVIEW_PENDING = "pending";
  private final JobRepository jobs;
  private final DeviceRepository devices;
  private final DeviceProvisioner provisioner;
  private final ProfileFinalizer finalizer;
  private final ProfileStore profiles;
  private final ArtifactStore artifacts;

  public ApprovalService(
      JobRepository jobs,
      DeviceRepository devices,
      DeviceProvisioner provisioner,
      ProfileFinalizer finalizer,
      ProfileStore profiles,
      ArtifactStore artifacts) {
    this.jobs = jobs;
    this.devices = devices;
    this.provisioner = provisioner;
    this.finalizer = finalizer;
    this.profiles = profiles;
    this.artifacts = artifacts;
  }

  /** B3 요청 — 현장 확인 체크리스트(없으면 저장하지 않음). 승인과 함께 작업에 저장되어 A5에 보인다. */
  public record ApproveRequest(
      @Valid @Size(max = MAX_SITE_CHECKS) List<@Valid SiteCheck> siteChecks) {}

  /** B3 응답. */
  public record ApproveResult(String deviceId, String profileId, int profileVersion) {}

  public ApproveResult approve(String jobId, String approver, List<SiteCheck> siteChecks) {
    var job = jobs.get(jobId);
    var device = job.deviceOrNull();
    // 이미 승인됨(승인 뒤 멱등 응답 저장이 실패해 같은 키로 다시 옴 · 다른 키): I4 첫 결과로 같은 응답
    if (job.status() == Status.APPROVED && device != null && device.deviceId() != null)
      return result(device.deviceId(), finalizer.finalize(jobId, approver));
    if (job.status() != Status.REVIEW) throw ApiException.conflict("Job is not in review");
    if (device == null) throw ApiException.conflict("Job has no device");
    if (jobs.countReviewLeft(jobId) > 0)
      throw new ApiException(ErrorCode.REVIEW_NOT_DONE, "검토가 남아 있습니다.");
    if (device.deviceId() == null) {
      jobs.assignDeviceId(jobId, Ids.next("dev_"));
      job = jobs.get(jobId);
      device = job.deviceOrNull();
    }
    String deviceId = device.deviceId();
    var finalized = finalizer.finalize(jobId, approver);
    String profileId = finalized.profileId();
    int version = finalized.profileVersion();
    var profile = readProfile(finalized.s3Key());
    var connection = job.connection() != null ? job.connection() : profile.connection();
    artifacts.write(
        profileId,
        version,
        new SpecPdfWriter.Spec(
            profile,
            new SpecPdfWriter.DeviceInfo(device.name(), device.site(), device.floor(), deviceId),
            connection,
            // 승인 기록은 I4가 확정한 값 (동시 승인 · 재시도에도 같은 내용)
            String.valueOf(profile.createdBy()),
            String.valueOf(profile.createdAt()),
            reviews(jobId)));
    devices.register(
        Device.registered(
            deviceId,
            device.name(),
            device.site(),
            device.floor(),
            finalized.vendor(),
            finalized.model(),
            connection == null || connection.transport() == null
                ? null
                : connection.transport().value(),
            profileId,
            version,
            Boolean.TRUE.equals(job.fromCache())));
    provisioner.connect(
        deviceId,
        new DeviceProvisioner.ConfigDesired(profileId, version, finalized.s3Key(), connection));
    jobs.approve(jobId, siteChecks);
    return result(deviceId, finalized);
  }

  private static ApproveResult result(String deviceId, ProfileFinalizer.Finalized finalized) {
    return new ApproveResult(deviceId, finalized.profileId(), finalized.profileVersion());
  }

  /** 검토한 job_points 줄 (reviewStatus가 pending이 아닌 것) — 연동 설정서의 승인 기록. */
  private List<SpecPdfWriter.Review> reviews(String jobId) {
    return jobs.allPoints(jobId).stream()
        .filter(point ->
            point.path("reviewStatus").isString()
                && !REVIEW_PENDING.equals(point.get("reviewStatus").stringValue()))
        .map(point ->
            new SpecPdfWriter.Review(
                text(point, "pointId"), text(point, "reviewStatus"), text(point, "reviewNote")))
        .toList();
  }

  private static String text(JsonNode node, String key) {
    var value = node.get(key);
    return value == null || value.isNull() ? null : value.asString();
  }

  private ProfileDoc readProfile(String key) {
    try {
      return profiles
          .read(key)
          .orElseThrow(() -> new ApiException(ErrorCode.INTERNAL, "확정 프로파일이 없습니다."));
    } catch (ProfileStore.Unreadable broken) {
      throw new ApiException(ErrorCode.UPSTREAM_AI_FAILED, "확정 프로파일을 읽을 수 없습니다.", broken);
    }
  }
}
