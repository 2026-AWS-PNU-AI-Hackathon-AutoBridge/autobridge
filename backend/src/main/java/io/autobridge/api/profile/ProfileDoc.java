package io.autobridge.api.profile;

import io.autobridge.api.device.ConnectionSettings;
import java.util.List;

/**
 * 확정 프로파일 {@code profiles/{id}/v{n}/profile.json} (메시지 계약 ProfileDoc). AI(I4)가 쓰고 backend는 읽기만 한다.
 * 제어 허용 목록 · 산출물 · 등록부 상세가 쓰는 칸만 둔다(나머지 칸은 읽을 때 버린다).
 */
public record ProfileDoc(
    String profileId,
    Integer version,
    DeviceInfo device,
    ConnectionSettings connection,
    List<Point> points,
    List<String> siteChecks,
    String createdBy,
    String createdAt) {

  public ProfileDoc {
    points = points == null ? List.of() : points;
    siteChecks = siteChecks == null ? List.of() : siteChecks;
  }

  public record DeviceInfo(String vendor, String model, String kind, String docVersion) {}

  /** 포인트 한 줄. access는 read · write. */
  public record Point(
      String pointId,
      String labelKo,
      String kind,
      String unit,
      Source source,
      Transform transform,
      Bacnet bacnet,
      String confidence,
      Evidence evidence,
      String access) {
    public boolean writable() {
      return "write".equals(access);
    }
  }

  /** Modbus 칸: fc · register(문서 번호) · address(0부터) · count · type · wordOrder. */
  public record Source(
      Integer fc,
      Integer register,
      Integer address,
      Integer count,
      String type,
      String wordOrder) {}

  public record Transform(String expr) {}

  public record Bacnet(String objectType, Integer instance, String units) {}

  public record Evidence(Integer page, Integer row, String text) {}
}
