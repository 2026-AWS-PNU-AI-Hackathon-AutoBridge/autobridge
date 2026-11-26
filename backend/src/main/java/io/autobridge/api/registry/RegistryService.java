package io.autobridge.api.registry;

import io.autobridge.api.ai.AiApiClient;
import io.autobridge.api.aws.S3Keys;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.common.Ids;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.device.ConnectionSettings;
import io.autobridge.api.device.Device;
import io.autobridge.api.device.DeviceProvisioner;
import io.autobridge.api.profile.ProfileDoc;
import io.autobridge.api.profile.ProfileStore;
import io.autobridge.api.registry.RegistryRepository.Entry;
import io.autobridge.api.registry.RegistryRepository.RegressionRun;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.TreeMap;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;

/** 등록부 목록(F1) · 상세(F2) · 장치 식별(F3) · 설비 연결(F4). */
@Service
public class RegistryService {
  /** I5 읽기 제한 — ai-api 한도보다 조금 길게. */
  static final Duration IDENTIFY_TIMEOUT = Duration.ofSeconds(17);

  /** I6 읽기 제한 — ai-api 한도(20초)보다 조금 길게. */
  static final Duration QUICK_TEST_TIMEOUT = Duration.ofSeconds(22);

  private final RegistryRepository repository;
  private final AiApiClient ai;
  private final DeviceProvisioner provisioner;
  private final ProfileStore profiles;
  private final String site;

  public RegistryService(
      RegistryRepository repository,
      AiApiClient ai,
      DeviceProvisioner provisioner,
      ProfileStore profiles,
      AutobridgeProperties properties) {
    this.repository = repository;
    this.ai = ai;
    this.provisioner = provisioner;
    this.profiles = profiles;
    this.site = properties.site();
  }

  /** F1 응답 (계약 ProfileList). */
  public record ProfileList(List<ProfileSummary> items) {}

  public record ProfileSummary(
      String profileId,
      String vendor,
      String model,
      String docVersion,
      int latestVersion,
      int devicesCount,
      RegressionBrief lastRegression) {}

  public record RegressionBrief(String ts, double passRate) {}

  /** F2 응답 (계약 ProfileDetail). version을 고르면 selectedVersion · points가 함께 온다. */
  public record ProfileDetail(
      String profileId,
      String vendor,
      String model,
      String docVersion,
      List<VersionSummary> versions,
      JsonNode memory,
      Integer selectedVersion,
      List<PointView> points) {}

  public record VersionSummary(
      Integer version, String createdAt, String createdBy, String reason, Integer pointsCount) {}

  public record PointView(
      String pointId,
      String labelKo,
      String unit,
      String access,
      SourceView source,
      EvidenceView evidence) {}

  public record SourceView(
      Integer fc, Integer register, Integer address, Integer count, String type) {}

  public record EvidenceView(Integer page, Integer row, String text) {}

  /** F3 요청 (계약 IdentifyRequest). */
  public record IdentifyRequest(@NotNull @Valid ConnectionSettings.Input connection) {}

  /** F4 요청 (계약 DeviceCreate). */
  public record DeviceCreate(
      @NotNull String profileId,
      @NotNull Integer version,
      @NotNull String name,
      // 설비 목록(C1)은 사이트별 GSI로 읽는다 — 빈 값 금지
      @NotBlank String site,
      @NotNull String floor,
      @NotNull @Valid ConnectionSettings.Input connection) {}

  /** F4 응답 (계약 DeviceCreated). */
  public record DeviceCreated(String deviceId, QuickTest quickTest) {}

  public record QuickTest(int passed, int total) {}

  /** I6 결과 (내부 계약 QuickTestResult). */
  record QuickTestResult(Integer passed, Integer total, JsonNode failed) {}

  record Identify(ConnectionSettings connection) {}

  record QuickTestRequest(String profileId, int version, ConnectionSettings connection) {}

  /** F1 — 프로파일마다 최신 판 한 줄 + 쓰는 설비 수 + 마지막 정기 시험. */
  public ProfileList list() {
    var latest = new TreeMap<String, Entry>();
    var firstCreated = new HashMap<String, String>();
    for (var item : repository.all()) {
      String id = item.profileId();
      latest.merge(id, item, (a, b) -> number(a.version()) >= number(b.version()) ? a : b);
      firstCreated.merge(
          id, String.valueOf(item.createdAt()), (a, b) -> a.compareTo(b) <= 0 ? a : b);
    }
    var counts = repository.deviceCounts();
    var run = repository.latestRegression(site);
    var items = new ArrayList<ProfileSummary>();
    latest.forEach((id, item) ->
        items.add(
            new ProfileSummary(
                id,
                item.vendor(),
                item.model(),
                item.docVersion(),
                number(item.version()),
                counts.getOrDefault(id, 0),
                regression(run, firstCreated.get(id)))));
    return new ProfileList(items);
  }

  /** 마지막 정기 시험 그대로. 프로파일이 생기기 전 실행이면 null. */
  private static RegressionBrief regression(RegressionRun run, String since) {
    if (run == null || run.ts() == null || run.passRate() == null || run.ts().compareTo(since) < 0)
      return null;
    return new RegressionBrief(run.ts(), run.passRate().doubleValue());
  }

  /** F2. version이 있으면 그 판의 포인트 목록(points) · selectedVersion을 함께. 없는 판이면 404. */
  public ProfileDetail detail(String profileId, Integer version) {
    var versions = repository.versions(profileId);
    if (versions.isEmpty()) throw ApiException.notFound("Profile not found");
    var latest = versions.getFirst();
    return new ProfileDetail(
        profileId,
        latest.vendor(),
        latest.model(),
        latest.docVersion(),
        versions.stream()
            .map(v ->
                new VersionSummary(
                    v.version(), v.createdAt(), v.createdBy(), v.reason(), v.pointsCount()))
            .toList(),
        latest.memory() != null && !latest.memory().isNull()
            ? latest.memory()
            : JsonNodeFactory.instance.arrayNode(),
        version,
        version == null ? null : points(profileId, version));
  }

  /** 판 하나의 확정 프로파일(S3 profile.json)에서 포인트 목록. */
  private List<PointView> points(String profileId, int version) {
    if (version < 1) throw ApiException.invalid("version must be 1 or more");
    var entry = repository.version(profileId, version);
    if (entry == null) throw ApiException.notFound("Profile version not found");
    ProfileDoc profile;
    try {
      profile =
          profiles
              .read(key(entry, profileId, version))
              .orElseThrow(() -> ApiException.notFound("Profile file not found"));
    } catch (ProfileStore.Unreadable broken) {
      throw new ApiException(ErrorCode.INTERNAL, "Profile is unreadable", broken);
    }
    return profile.points().stream()
        .filter(java.util.Objects::nonNull)
        .map(point -> {
          var source = point.source();
          var evidence = point.evidence();
          return new PointView(
              point.pointId(),
              point.labelKo(),
              point.unit(),
              point.access() == null ? "read" : point.access(),
              source == null
                  ? new SourceView(null, null, null, null, null)
                  : new SourceView(
                      source.fc(),
                      source.register(),
                      source.address(),
                      source.count(),
                      source.type()),
              evidence == null
                  ? new EvidenceView(null, null, null)
                  : new EvidenceView(evidence.page(), evidence.row(), evidence.text()));
        })
        .toList();
  }

  /** F3 — 연결 설정으로 장치를 읽어 제조사 · 모델을 찾는다 (ai-api I5 결과 그대로). */
  public JsonNode identify(IdentifyRequest body) {
    return ai.post(
        "/v1/devices/identify", new Identify(body.connection().settings()), IDENTIFY_TIMEOUT);
  }

  /** F4 — 프로파일 확인 → I6 빠른 시험 → 모두 통과하면 설비 · Thing · config Shadow → 201. */
  public DeviceCreated connect(DeviceCreate body) {
    var connection = body.connection().settings();
    // DynamoDB 키는 빈 문자열을 받지 않으므로 빈 profileId는 없는 프로파일(404)로 본다.
    var entry =
        body.profileId().isEmpty() ? null : repository.version(body.profileId(), body.version());
    if (entry == null) throw ApiException.notFound("Profile version not found");

    var result =
        ai.post(
            "/v1/devices/quick-test",
            new QuickTestRequest(body.profileId(), body.version(), connection),
            QUICK_TEST_TIMEOUT,
            QuickTestResult.class);
    if (result.passed() == null
        || result.total() == null
        || result.failed() == null
        || !result.failed().isArray())
      throw new ApiException(ErrorCode.UPSTREAM_AI_FAILED, "AI 응답 실패");
    int passed = result.passed();
    int total = result.total();
    if (total == 0 || passed != total || !result.failed().isEmpty())
      throw ApiException.conflict("Quick test failed (" + passed + "/" + total + ")");

    String deviceId = Ids.next("dev_");
    var device =
        Device.registered(
            deviceId,
            body.name(),
            body.site(),
            body.floor(),
            entry.vendor(),
            entry.model(),
            connection.transport().value(),
            body.profileId(),
            body.version(),
            false);
    provisioner.provision(
        device,
        new DeviceProvisioner.ConfigDesired(
            body.profileId(),
            body.version(),
            key(entry, body.profileId(), body.version()),
            connection));
    return new DeviceCreated(deviceId, new QuickTest(passed, total));
  }

  /** 등록부에 적힌 s3Key, 없으면 규칙 경로. */
  private static String key(Entry entry, String profileId, int version) {
    return entry.s3Key() != null && !entry.s3Key().isBlank()
        ? entry.s3Key()
        : S3Keys.profile(profileId, version);
  }

  private static int number(Integer value) {
    return value == null ? 0 : value;
  }
}
