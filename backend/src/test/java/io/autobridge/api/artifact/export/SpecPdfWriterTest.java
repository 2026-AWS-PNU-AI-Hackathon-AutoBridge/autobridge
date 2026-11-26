package io.autobridge.api.artifact.export;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.device.ConnectionSettings;
import io.autobridge.api.device.Transport;
import io.autobridge.api.support.TestProfiles;
import java.util.List;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;

class SpecPdfWriterTest {
  @Test
  void specPdfIsA4WithKoreanTextAndSevenSections() throws Exception {
    var spec =
        new SpecPdfWriter.Spec(
            TestProfiles.profile(),
            new SpecPdfWriter.DeviceInfo("PM-01", "main", "B1", "dev_123"),
            new ConnectionSettings(
                Transport.MODBUS_TCP, "10.0.3.21", 5020, null, null, null, null, 1000),
            "usr_dev",
            "2026-11-21T05:03:00Z",
            List.of(new SpecPdfWriter.Review("energy_active_import", "ok", "확인")));
    byte[] pdf = new SpecPdfWriter().write(spec);
    try (var document = Loader.loadPDF(pdf)) {
      var size = document.getPage(0).getMediaBox();
      assertEquals(PDRectangle.A4.getWidth(), size.getWidth(), 1);
      assertEquals(PDRectangle.A4.getHeight(), size.getHeight(), 1);
      // 표 칸 안 줄바꿈이 있어 공백을 지우고 비교합니다.
      String text = new PDFTextStripper().getText(document).replaceAll("\\s", "");
      for (var heading : "1.장치정보,2.통신설정,3.포인트목록,4.BACnet객체,5.현장확인항목,6.근거쪽목록,7.승인기록".split(","))
        assertTrue(text.contains(heading), heading);
      assertTrue(text.contains("누적전력량"));
      assertTrue(text.contains("float32"));
      assertTrue(text.contains("Giga카운터곱셈값<확인>"));
      assertTrue(text.contains("PM-01.energy_active_import"));
      assertTrue(text.contains("modbus_tcp")); // 통신 방식은 계약 값 그대로
      assertTrue(text.contains("확인"));
      assertTrue(document.getPage(0).getResources().getFontNames().iterator().hasNext());
    }
  }
}
