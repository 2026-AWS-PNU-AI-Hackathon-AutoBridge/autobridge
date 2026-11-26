package io.autobridge.api.artifact.export;

import com.openhtmltopdf.pdfboxout.PdfRendererBuilder;
import io.autobridge.api.device.ConnectionSettings;
import io.autobridge.api.profile.ProfileDoc;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.util.List;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * integration_spec.pdf — A4, NotoSansKR 포함, docs/backend/artifacts.md의 7절 구성. XHTML →
 * openhtmltopdf.
 */
public class SpecPdfWriter {
  static final String FONT = "/fonts/NotoSansKR/NotoSansKR-Regular.ttf";

  /** 작업의 설비 (승인 때 정한 deviceId 포함). */
  public record DeviceInfo(String name, String site, String floor, String deviceId) {}

  /** 검토한 포인트 한 줄 (job_points의 reviewStatus · reviewNote). */
  public record Review(String pointId, String status, String note) {}

  public record Spec(
      ProfileDoc profile,
      DeviceInfo device,
      ConnectionSettings connection,
      String approver,
      String approvedAt,
      List<Review> reviews) {
    public Spec {
      profile =
          profile == null
              ? new ProfileDoc(null, null, null, null, null, null, null, null)
              : profile;
      device = device == null ? new DeviceInfo(null, null, null, null) : device;
      reviews = reviews == null ? List.of() : reviews;
    }
  }

  public byte[] write(Spec spec) {
    var out = new ByteArrayOutputStream();
    try {
      var builder = new PdfRendererBuilder();
      builder.useFont(() -> SpecPdfWriter.class.getResourceAsStream(FONT), "Noto Sans KR");
      builder.withHtmlContent(html(spec), null);
      builder.toStream(out);
      builder.run();
    } catch (Exception error) {
      throw new IllegalStateException("integration_spec.pdf could not be rendered", error);
    }
    return out.toByteArray();
  }

  static String html(Spec spec) {
    var profile = spec.profile();
    var points = profile.points();
    var device = spec.device();
    var info =
        profile.device() == null
            ? new ProfileDoc.DeviceInfo(null, null, null, null)
            : profile.device();
    var h = new StringBuilder();
    h.append("<html><head><style>")
        .append("@page{size:A4;margin:16mm}body{font-family:'Noto Sans KR';font-size:9pt}")
        .append("h1{font-size:16pt}h2{font-size:12pt;margin-top:14pt}")
        .append("table{width:100%;border-collapse:collapse}")
        .append("td,th{border:1px solid #999;padding:2pt 3pt;text-align:left}")
        .append("</style></head><body>");
    h.append("<h1>연동 설정서 — ").append(e(device.name())).append("</h1>");

    h.append("<h2>1. 장치 정보</h2>");
    table(
        h,
        null,
        List.of(
            List.of("설비 이름", text(device.name())),
            List.of("위치", text(device.site()) + " / " + text(device.floor())),
            List.of("설비 ID", text(device.deviceId())),
            List.of("제조사", text(info.vendor())),
            List.of("모델", text(info.model())),
            List.of("종류", text(info.kind())),
            List.of("문서 버전", text(info.docVersion())),
            List.of("프로파일", text(profile.profileId()) + " v" + text(profile.version()))));

    h.append("<h2>2. 통신 설정</h2>");
    var c = spec.connection();
    table(
        h,
        null,
        List.of(
            List.of("transport", c == null || c.transport() == null ? "" : c.transport().value()),
            List.of("host", text(c == null ? null : c.host())),
            List.of("port", text(c == null ? null : c.port())),
            List.of("slaveId", text(c == null ? null : c.slaveId())),
            List.of("baud", text(c == null ? null : c.baud())),
            List.of("parity", text(c == null ? null : c.parity())),
            List.of("deviceInstance", text(c == null ? null : c.deviceInstance())),
            List.of("pollMs", text(c == null ? null : c.pollMs()))));

    h.append("<h2>3. 포인트 목록</h2>");
    table(
        h,
        Csv.columns("pointId,이름,단위,fc,register,address,count,type,wordOrder,expr,access"),
        points.stream().map(SpecPdfWriter::pointRow).toList());

    h.append("<h2>4. BACnet 객체</h2>");
    table(
        h,
        Csv.columns("objectType,instance,objectName,units,pointId"),
        points.stream()
            .filter(p -> p.bacnet() != null)
            .map(p ->
                List.of(
                    text(p.bacnet().objectType()),
                    text(p.bacnet().instance()),
                    text(device.name()) + "." + text(p.pointId()),
                    text(p.bacnet().units()),
                    text(p.pointId())))
            .toList());

    h.append("<h2>5. 현장 확인 항목</h2><ol>");
    profile.siteChecks().forEach(check -> h.append("<li>").append(e(check)).append("</li>"));
    h.append("</ol>");

    h.append("<h2>6. 근거 쪽 목록</h2>");
    var pages = new TreeMap<Integer, TreeSet<String>>();
    for (var p : points)
      if (p.evidence() != null && p.evidence().page() != null)
        pages.computeIfAbsent(p.evidence().page(), k -> new TreeSet<>()).add(text(p.pointId()));
    table(
        h,
        List.of("쪽", "포인트"),
        pages.entrySet().stream()
            .map(entry -> List.<Object>of(entry.getKey(), String.join(", ", entry.getValue())))
            .toList());

    h.append("<h2>7. 승인 기록</h2>");
    table(
        h,
        null,
        List.of(List.of("승인자", text(spec.approver())), List.of("승인 시각", text(spec.approvedAt()))));
    table(
        h,
        List.of("검토한 포인트", "결과", "메모"),
        spec.reviews().stream()
            .map(r -> List.of(text(r.pointId()), text(r.status()), text(r.note())))
            .toList());
    return h.append("</body></html>").toString();
  }

  private static List<String> pointRow(ProfileDoc.Point p) {
    var source =
        p.source() == null ? new ProfileDoc.Source(null, null, null, null, null, null) : p.source();
    return List.of(
        text(p.pointId()),
        text(p.labelKo()),
        text(p.unit()),
        text(source.fc()),
        text(source.register()),
        text(source.address()),
        text(source.count()),
        text(source.type()),
        text(source.wordOrder()),
        text(p.transform() == null ? null : p.transform().expr()),
        text(p.access()));
  }

  private static void table(StringBuilder h, List<String> header, List<? extends List<?>> rows) {
    h.append("<table>");
    if (header != null) {
      h.append("<tr>");
      header.forEach(cell -> h.append("<th>").append(e(cell)).append("</th>"));
      h.append("</tr>");
    }
    for (var row : rows) {
      h.append("<tr>");
      row.forEach(cell -> h.append("<td>").append(e(cell)).append("</td>"));
      h.append("</tr>");
    }
    h.append("</table>");
  }

  private static String text(Object value) {
    if (value == null) return "";
    return value instanceof BigDecimal number ? number.toPlainString() : value.toString();
  }

  /** XHTML 본문 글자 이스케이프 (XML에 못 쓰는 제어 문자는 지움). */
  static String e(Object value) {
    String clean = text(value).replaceAll("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]", "");
    return clean.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
  }
}
