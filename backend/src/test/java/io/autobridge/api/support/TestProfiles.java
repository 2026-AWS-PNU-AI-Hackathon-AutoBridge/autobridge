package io.autobridge.api.support;

import io.autobridge.api.profile.ProfileDoc;

/** 시험용 확정 프로파일 — docs/contracts/examples.json의 ProfileDoc 예시 포인트 + 쉼표 · 따옴표가 든 이름 포인트. */
public final class TestProfiles {
  private TestProfiles() {}

  public static final String JSON =
      """
      {"schemaVersion":"1.0","profileId":"prof_lselectric_gimac1000","version":1,
       "device":{"vendor":"LS ELECTRIC","model":"GIMAC1000","kind":"elec_meter",
       "docVersion":"V4.4"},"connection":{"transport":"modbus_tcp","pollMs":1000},
       "points":[{"pointId":"energy_active_import","labelKo":"누적 전력량","kind":"requested",
         "unit":"kWh","source":{"fc":4,"register":30033,"address":32,"count":2,
         "type":"float32","wordOrder":"ABCD"},
         "transform":{"expr":"(raw + giga * 1e9) * 0.001","inputs":{}},
         "bacnet":{"objectType":"analog-input","instance":4,"units":"kilowatt-hours"},
         "confidence":"review","evidence":{"page":1,"row":36,"text":"순방향유효전력량"},
         "access":"read","range":[0,999999999.9],"requires":null},
        {"pointId":"volt_avg","labelKo":"전압, \\"평균\\"","kind":"standard","unit":"V",
         "source":{"fc":4,"register":null,"address":0,"count":2,"type":"float32",
         "wordOrder":"ABCD"},"transform":{"expr":"raw","inputs":{}},
         "bacnet":{"objectType":"analog-input","instance":1,"units":"volts"},
         "confidence":"high","evidence":{"page":3,"row":null,"text":"전압"},
         "access":"read","range":[0,600]}],
       "siteChecks":["두 칸 순서(SWAP) 실제 설정","Giga 카운터 곱셈값 <확인>"],
       "createdBy":"usr_dev","createdAt":"2026-11-21T05:02:00Z"}
      """;

  public static ProfileDoc profile() {
    return TestJson.parse(JSON, ProfileDoc.class);
  }

  public static byte[] bytes() {
    return JSON.getBytes(java.nio.charset.StandardCharsets.UTF_8);
  }
}
