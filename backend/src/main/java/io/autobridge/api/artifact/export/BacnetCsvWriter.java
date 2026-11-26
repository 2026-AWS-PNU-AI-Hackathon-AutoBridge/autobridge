package io.autobridge.api.artifact.export;

import io.autobridge.api.profile.ProfileDoc;
import java.nio.charset.StandardCharsets;
import java.util.List;

/** bacnet_objects.csv — docs/backend/artifacts.md 열 순서, objectName = {deviceName}.{pointId}. */
public class BacnetCsvWriter {
  public static final List<String> HEADER =
      Csv.columns("objectType,instance,objectName,description,units,pointId,modbusRegister");

  public byte[] write(ProfileDoc profile, String deviceName) {
    var text = new StringBuilder(Csv.row(HEADER));
    for (var point : profile.points()) {
      if (point == null || point.bacnet() == null) continue;
      var bacnet = point.bacnet();
      var source = point.source();
      Integer register = source == null ? null : source.register();
      text.append(
          Csv.row(
              bacnet.objectType(),
              bacnet.instance(),
              deviceName + "." + point.pointId(),
              point.labelKo(),
              bacnet.units(),
              point.pointId(),
              register != null ? register : source == null ? null : source.address()));
    }
    return text.toString().getBytes(StandardCharsets.UTF_8);
  }
}
