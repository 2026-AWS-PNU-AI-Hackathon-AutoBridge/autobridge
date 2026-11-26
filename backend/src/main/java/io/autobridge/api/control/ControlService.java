package io.autobridge.api.control;

import io.autobridge.api.aws.ShadowClient;
import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.ErrorCode;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.control.ControlRepository.Changes;
import io.autobridge.api.control.ControlTypes.AuditAction;
import io.autobridge.api.control.ControlTypes.CommandDesired;
import io.autobridge.api.control.ControlTypes.ControlList;
import io.autobridge.api.control.ControlTypes.DecisionRequest;
import io.autobridge.api.control.ControlTypes.DecisionResult;
import io.autobridge.api.control.ControlTypes.Item;
import io.autobridge.api.control.ControlTypes.Request;
import io.autobridge.api.control.ControlTypes.Status;
import io.autobridge.api.device.Device;
import io.autobridge.api.device.DeviceRepository;
import io.autobridge.api.device.DeviceStatus;
import io.autobridge.api.profile.ProfileDoc;
import io.autobridge.api.profile.ProfileStore;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantLock;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

/**
 * 제어 요청 조회(E3) · 승인 · 거절 · 승인 없이 실행 시도(E4). 상태 전이는 docs/backend/data-model.md 6절.
 *
 * <p>설비당 명령 하나씩: 같은 설비의 승인은 JVM 안 잠금으로 줄을 세운다. backend는 ECS 작업 하나(desiredCount 1)로 돈다는 전제이고, 배포 중
 * 잠깐 두 작업이 겹쳐도 command Shadow의 진행 중 요청 확인(busy)과 DynamoDB 조건부 전이가 두 번째 명령을 막는다.
 */
@Service
public class ControlService {
  static final String SHADOW = "command";
  static final int LIMIT = 50; // 최근 50개를 한 번에
  static final Duration LEASE = Duration.ofSeconds(30); // approved 재개 전 다른 승인이 끝나길 기다리는 시간
  static final Duration PENDING_FOR = Duration.ofMinutes(30); // E3 expiresAt (표시용 승인 마감)
  private final ControlRepository repository;
  private final ShadowCommandReconciler reconciler;
  private final DeviceRepository devices;
  private final ShadowClient shadows;
  private final ProfileStore profiles;
  private final AutobridgeProperties properties;
  private final Map<String, ReentrantLock> locks = new ConcurrentHashMap<>();

  public ControlService(
      ControlRepository repository,
      ShadowCommandReconciler reconciler,
      DeviceRepository devices,
      ShadowClient shadows,
      ProfileStore profiles,
      AutobridgeProperties properties) {
    this.repository = repository;
    this.reconciler = reconciler;
    this.devices = devices;
    this.shadows = shadows;
    this.profiles = profiles;
    this.properties = properties;
  }

  /**
   * E3 — 설비(없으면 사이트의 모든 설비)의 최근 요청. executing은 Shadow reported로 먼저 확인하고, status 필터는 확인한 뒤의 상태에
   * 적용한다.
   */
  public ControlList list(String deviceId, String status) {
    var filter = status == null || status.isBlank() ? null : status;
    var known = new HashMap<String, Device>();
    boolean one = deviceId != null && !deviceId.isBlank();
    if (one) devices.find(deviceId).ifPresent(device -> known.put(deviceId, device));
    else devices.bySite(properties.site()).forEach(device -> known.put(device.deviceId(), device));
    // 지운 설비의 요청도 보여 준다 — 이름 · 층만 null
    var deviceIds = one ? List.of(deviceId) : List.copyOf(new TreeSet<>(known.keySet()));
    var items =
        deviceIds.stream()
            .flatMap(id -> repository.byDevice(id, LIMIT).stream())
            .sorted(
                Comparator.comparing((Request item) -> String.valueOf(item.createdAt())).reversed())
            .limit(LIMIT)
            .map(reconciler::check)
            .filter(item ->
                filter == null || item.status() != null && filter.equals(item.status().value()))
            .map(item -> view(item, known.get(item.deviceId())))
            .toList();
    return new ControlList(items, repository.blocked(properties.site(), LIMIT));
  }

  private Item view(Request item, Device device) {
    return new Item(
        item.requestId(),
        item.deviceId(),
        item.command(),
        item.reason(),
        item.evidence(),
        item.impact(),
        item.risk(),
        item.status(),
        item.proposedBy(),
        item.decidedBy(),
        nullIfMissing(item.readback()),
        item.createdAt(),
        item.updatedAt(),
        repository.audits(item.requestId()),
        expiresAt(item),
        device == null ? null : device.name(),
        device == null ? null : device.floor(),
        item.version() == null ? 1 : item.version());
  }

  private static JsonNode nullIfMissing(JsonNode node) {
    return node == null || node.isNull() ? null : node;
  }

  /** pending 제안의 승인 마감(화면 표시용, createdAt + 30분). 끝난 요청 · 시각을 모르면 null. 서버가 막지는 않는다. */
  static String expiresAt(Request item) {
    if (item.status() != Status.PENDING || item.createdAt() == null) return null;
    try {
      return Instant.parse(item.createdAt()).plus(PENDING_FOR).toString();
    } catch (DateTimeParseException broken) {
      return null;
    }
  }

  public DecisionResult decide(String requestId, DecisionRequest body, String actor) {
    String note = body.note() == null || body.note().isBlank() ? null : body.note();
    var item = repository.get(requestId);
    if (item == null) throw ApiException.notFound("Control request not found");
    var status = item.status();
    return switch (body.decision()) {
      case EXECUTE -> {
        if (status != Status.PENDING) throw conflict(status);
        // 상태는 그대로 두고 무단 시도만 기록한다.
        repository.audit(
            requestId,
            actor,
            AuditAction.DENIED_WITHOUT_APPROVAL,
            "승인 없이 실행 시도" + (note == null ? "" : " — " + note));
        throw new ApiException(ErrorCode.NOT_APPROVED, "Request is not approved");
      }
      case REJECT -> {
        if (repository.transition(
                requestId, Status.PENDING, Status.REJECTED, Changes.decidedBy(actor))
            == null) throw conflict(status);
        repository.audit(requestId, actor, AuditAction.REJECTED, note);
        yield new DecisionResult(true, Status.REJECTED);
      }
      case APPROVE -> approve(item, actor, note);
    };
  }

  /**
   * 가상 미터 · 허용 목록 재검사 → (설비 잠금 · 진행 중 명령 없음) pending→approved → command Shadow desired →
   * approved→executing. approved에서 멈춘 요청(Shadow 쓰기 실패)은 LEASE가 지난 뒤 updatedAt 조건으로 하나만 이어서 실행한다.
   */
  private DecisionResult approve(Request item, String actor, String note) {
    String requestId = item.requestId();
    String deviceId = item.deviceId();
    var status = item.status();
    if (status != Status.PENDING && status != Status.APPROVED) throw conflict(status);
    // 쓰기는 가상 미터에만 ("*"는 로컬 전용 — 모든 설비가 가상 미터 하나를 봄, TwinService와 같음)
    if (!properties.meter(deviceId)) throw notAllowed("Control is limited to virtual meters");
    var device = devices.get(deviceId);
    if (!DeviceStatus.online(devices.latestTelemetryOrNull(deviceId), System.currentTimeMillis()))
      throw new ApiException(ErrorCode.DEVICE_OFFLINE, "Device is offline");
    if (!AllowList.allowed(profile(device), item.command()))
      throw notAllowed("Command is not in the allow list");
    var lock = locks.computeIfAbsent(deviceId, id -> new ReentrantLock());
    lock.lock();
    try {
      if (busy(deviceId, requestId))
        throw ApiException.conflict("Another command is in progress for this device");
      Request claimed;
      if (status == Status.PENDING) {
        claimed =
            repository.transition(
                requestId, Status.PENDING, Status.APPROVED, Changes.decidedBy(actor));
        if (claimed == null) throw conflict(status);
        repository.audit(requestId, actor, AuditAction.APPROVED, note);
      } else {
        String since = item.updatedAt();
        if (since == null || Instant.parse(since).plus(LEASE).isAfter(Instant.now()))
          throw conflict(status);
        claimed =
            repository.transition(requestId, Status.APPROVED, Status.APPROVED, Changes.NONE, since);
        if (claimed == null) throw conflict(status);
      }
      shadows.updateDesired(deviceId, SHADOW, new CommandDesired(requestId, item.command()));
      // 실행권: claimed.updatedAt 그대로일 때만 executing
      if (repository.transition(
              requestId, Status.APPROVED, Status.EXECUTING, Changes.NONE, claimed.updatedAt())
          == null) throw conflict(Status.APPROVED);
      repository.audit(requestId, actor, AuditAction.EXECUTING, null);
      return new DecisionResult(true, Status.EXECUTING);
    } finally {
      lock.unlock();
    }
  }

  /** 설비의 확정 프로파일 (없으면 null → 허용 안 됨). */
  private ProfileDoc profile(Device device) {
    if (!device.confirmed()) return null;
    try {
      return profiles.read(device.profileId(), device.profileVersion()).orElse(null);
    } catch (ProfileStore.Unreadable broken) {
      throw new ApiException(ErrorCode.INTERNAL, "Profile is unreadable", broken);
    }
  }

  /**
   * command Shadow desired의 다른 요청이 DB에서 아직 approved · executing이면 진행 중. reported가 왔어도 E3이 그 결과(done
   * · failed와 readback)를 저장하기 전에 덮어쓰면 앞 결과가 사라지므로 저장될 때까지 다음 승인을 막는다.
   */
  private boolean busy(String deviceId, String requestId) {
    var desired = shadows.get(deviceId, SHADOW).desired();
    var other = desired == null ? null : desired.path("requestId");
    if (other == null || !other.isString() || other.stringValue().equals(requestId)) return false;
    var previous = repository.get(other.stringValue());
    return previous != null
        && Set.of(Status.APPROVED, Status.EXECUTING).contains(previous.status());
  }

  private static ApiException notAllowed(String detail) {
    return new ApiException(ErrorCode.COMMAND_NOT_ALLOWED, detail);
  }

  private static ApiException conflict(Status status) {
    return ApiException.conflict("Request is " + (status == null ? null : status.value()));
  }
}
