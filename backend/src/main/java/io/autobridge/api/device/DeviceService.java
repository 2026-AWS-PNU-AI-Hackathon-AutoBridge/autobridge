package io.autobridge.api.device;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.config.AutobridgeProperties;
import io.autobridge.api.device.DeviceViews.DeviceList;
import io.autobridge.api.device.DeviceViews.History;
import io.autobridge.api.device.DeviceViews.Item;
import io.autobridge.api.device.DeviceViews.Latest;
import io.autobridge.api.device.DeviceViews.Reading;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Service;

/** 설비 목록(C1) · 최신 값(C2) · 기록(C3) · 위치(C6) · 경보 확인(E7). */
@Service
public class DeviceService {
  /** C3 point → telemetry 칸 · 단위. */
  enum Point {
    VOLT("volt", "volt", "V"),
    CURR("curr", "curr", "A"),
    POWER_KW("power_kw", "powerKw", "kW"),
    ENERGY_KWH("energy_kwh", "energyKwh", "kWh"),
    PF("pf", "pf", "");

    final String value;
    final String attribute;
    final String unit;

    Point(String value, String attribute, String unit) {
      this.value = value;
      this.attribute = attribute;
      this.unit = unit;
    }

    static Point of(String value) {
      for (var point : values()) if (point.value.equals(value)) return point;
      throw ApiException.invalid("point is invalid");
    }
  }

  /** C3 range → 길이 · 평균 구간(ms, 0이면 원래 값). 24h는 점 수를 줄이려고 1분. */
  enum Range {
    SECONDS_30("30s", 30_000L, 0),
    MINUTES_30("30m", 1_800_000L, 10_000L),
    HOURS_24("24h", 86_400_000L, 60_000L);

    final String value;
    final long length;
    final long bucket;

    Range(String value, long length, long bucket) {
      this.value = value;
      this.length = length;
      this.bucket = bucket;
    }

    static Range of(String value) {
      for (var range : values()) if (range.value.equals(value)) return range;
      throw ApiException.invalid("range is invalid");
    }
  }

  /** 24h는 설비당 수만 항목을 읽으므로 같은 그래프를 잠깐 다시 쓴다(화면이 주기적으로 다시 부름). */
  static final long LONG_RANGE_CACHE_MS = 30_000;

  private final DeviceRepository devices;
  private final String site;
  private final Map<String, CachedSeries> longRange = new ConcurrentHashMap<>();

  private record CachedSeries(long expiresAt, History view) {}

  public DeviceService(DeviceRepository devices, AutobridgeProperties properties) {
    this.devices = devices;
    this.site = properties.site();
  }

  /** C1 — 설비 목록. status · latest는 마지막 telemetry로 계산. */
  public DeviceList list(String requestedSite) {
    String target = requestedSite == null || requestedSite.isBlank() ? site : requestedSite;
    long now = System.currentTimeMillis();
    var items = new ArrayList<Item>();
    for (var device : devices.bySite(target)) {
      var reading = devices.latestTelemetryOrNull(device.deviceId());
      Long seen = reading == null ? null : reading.tsMs();
      items.add(
          new Item(
              device.deviceId(),
              device.name(),
              device.site(),
              device.floor(),
              device.vendor(),
              device.model(),
              device.transport(),
              device.profileId(),
              device.profileVersion(),
              DeviceStatus.of(seen, reading == null ? null : reading.alarms(), now),
              seen == null ? null : Instant.ofEpochMilli(seen).toString(),
              reading == null ? null : new Latest(reading.volt(), reading.ts()),
              Boolean.TRUE.equals(device.fromCache()),
              device.locationOrNull(),
              device.alarmAckOrNull()));
    }
    return new DeviceList(items);
  }

  /** C6 — 평면도 위 위치 {floor, x, y} (x · y는 0~1 비율). */
  public DeviceViews.DeviceLocation saveLocation(
      String deviceId, DeviceRequests.LocationUpdate update) {
    var location = update.location();
    devices.setLocation(deviceId, location);
    return new DeviceViews.DeviceLocation(deviceId, location);
  }

  /** E7 — 경보 확인 {by, at, note}. 다시 확인하면 덮어쓴다. */
  public DeviceViews.AlarmAckResult acknowledgeAlarm(
      String deviceId, DeviceRequests.AlarmAckRequest request, String actor) {
    var ack = new Device.AlarmAck(actor, Instant.now().toString(), request.note());
    devices.setAlarmAck(deviceId, ack);
    return new DeviceViews.AlarmAckResult(deviceId, ack);
  }

  /** C3 — 그래프 기록. 30s는 원래 값, 30m은 10초 · 24h는 1분 구간 평균(구간 시작 시각). */
  public History history(String deviceId, String point, String range) {
    var metric = Point.of(point);
    var window = Range.of(range);
    devices.get(deviceId);
    if (window != Range.HOURS_24) return series(deviceId, metric, window);
    long now = System.currentTimeMillis();
    String key = deviceId + "#" + metric.value;
    var cached = longRange.get(key);
    if (cached != null && cached.expiresAt() > now) return cached.view();
    longRange.entrySet().removeIf(entry -> entry.getValue().expiresAt() <= now);
    var view = series(deviceId, metric, window);
    longRange.put(key, new CachedSeries(now + LONG_RANGE_CACHE_MS, view));
    return view;
  }

  private History series(String deviceId, Point point, Range range) {
    var rows = devices.series(deviceId, point.attribute, System.currentTimeMillis() - range.length);
    List<List<BigDecimal>> series = new ArrayList<>();
    if (range.bucket == 0) {
      rows.forEach(row -> series.add(List.of(row.tsMs(), row.value())));
    } else {
      var buckets = new TreeMap<Long, BigDecimal[]>();
      for (var row : rows) {
        long start = Math.floorDiv(row.tsMs().longValue(), range.bucket) * range.bucket;
        var sum =
            buckets.computeIfAbsent(
                start, k -> new BigDecimal[] {BigDecimal.ZERO, BigDecimal.ZERO});
        sum[0] = sum[0].add(row.value());
        sum[1] = sum[1].add(BigDecimal.ONE);
      }
      buckets.forEach((start, sum) ->
          series.add(
              List.of(
                  BigDecimal.valueOf(start),
                  sum[0].divide(sum[1], 4, RoundingMode.HALF_UP).stripTrailingZeros())));
    }
    return new History(deviceId, point.value, point.unit, range.value, series);
  }

  /** C2 — 최신 계측. 계측이 없으면 404. */
  public Reading latestReading(String deviceId) {
    devices.get(deviceId);
    var reading = devices.latestTelemetryOrNull(deviceId);
    if (reading == null) throw ApiException.notFound("No telemetry for device");
    return Reading.of(deviceId, reading);
  }
}
