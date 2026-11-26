package io.autobridge.api.artifact.export;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.profile.ProfileDoc;
import io.autobridge.api.support.TestProfiles;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.junit.jupiter.api.Test;

class ExportWritersTest {
  private static ProfileDoc profile() {
    return TestProfiles.profile();
  }

  @Test
  void pointsCsvHasBomContractHeaderAndQuotedCells() {
    byte[] bytes = new PointsCsvWriter().write(profile());
    assertTrue(
        Arrays.equals(new byte[] {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF}, Arrays.copyOf(bytes, 3)));
    var lines = new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8).split("\r\n");
    assertEquals(
        "pointId,labelKo,unit,fc,register,address,count,type,wordOrder,expr,access,"
            + "bacnetObjectType,bacnetInstance,bacnetUnits,confidence,evidencePage,evidenceRow",
        lines[0]);
    assertEquals(
        "energy_active_import,누적 전력량,kWh,4,30033,32,2,float32,ABCD,(raw + giga * 1e9) * 0.001,"
            + "read,analog-input,4,kilowatt-hours,review,1,36",
        lines[1]);
    assertEquals(
        "volt_avg,\"전압, \"\"평균\"\"\",V,4,,0,2,float32,ABCD,raw,read,analog-input,1,volts,high,3,",
        lines[2]);
    assertEquals(3, lines.length);
  }

  @Test
  void bacnetCsvNamesObjectsByDeviceAndFallsBackToAddress() {
    var lines =
        new String(new BacnetCsvWriter().write(profile(), "PM-01"), StandardCharsets.UTF_8)
            .split("\r\n");
    assertEquals(
        "objectType,instance,objectName,description,units,pointId,modbusRegister", lines[0]);
    assertEquals(
        "analog-input,4,PM-01.energy_active_import,누적 전력량,kilowatt-hours,energy_active_import,30033",
        lines[1]);
    assertEquals("analog-input,1,PM-01.volt_avg,\"전압, \"\"평균\"\"\",volts,volt_avg,0", lines[2]);
  }
}
