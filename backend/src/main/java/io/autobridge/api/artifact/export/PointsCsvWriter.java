package io.autobridge.api.artifact.export;

import io.autobridge.api.profile.ProfileDoc;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.function.Function;

/** points.csv — docs/backend/artifacts.md 열 순서, UTF-8 BOM, 쉼표, 헤더 1줄. */
public class PointsCsvWriter {
  public static final List<String> HEADER =
      Csv.columns(
          "pointId,labelKo,unit,fc,register,address,count,type,wordOrder,expr,access,"
              + "bacnetObjectType,bacnetInstance,bacnetUnits,confidence,evidencePage,evidenceRow");

  /** HEADER와 같은 순서의 칸. 중간 칸(source · bacnet …)이 없으면 빈 칸. */
  private static final List<Function<ProfileDoc.Point, Object>> CELLS =
      List.of(
          ProfileDoc.Point::pointId,
          ProfileDoc.Point::labelKo,
          ProfileDoc.Point::unit,
          p -> p.source() == null ? null : p.source().fc(),
          p -> p.source() == null ? null : p.source().register(),
          p -> p.source() == null ? null : p.source().address(),
          p -> p.source() == null ? null : p.source().count(),
          p -> p.source() == null ? null : p.source().type(),
          p -> p.source() == null ? null : p.source().wordOrder(),
          p -> p.transform() == null ? null : p.transform().expr(),
          ProfileDoc.Point::access,
          p -> p.bacnet() == null ? null : p.bacnet().objectType(),
          p -> p.bacnet() == null ? null : p.bacnet().instance(),
          p -> p.bacnet() == null ? null : p.bacnet().units(),
          ProfileDoc.Point::confidence,
          p -> p.evidence() == null ? null : p.evidence().page(),
          p -> p.evidence() == null ? null : p.evidence().row());

  public byte[] write(ProfileDoc profile) {
    var out = new ByteArrayOutputStream();
    out.writeBytes(new byte[] {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF});
    var text = new StringBuilder(Csv.row(HEADER));
    for (var point : profile.points())
      if (point != null)
        text.append(Csv.row(CELLS.stream().map(cell -> cell.apply(point)).toList()));
    out.writeBytes(text.toString().getBytes(StandardCharsets.UTF_8));
    return out.toByteArray();
  }
}
