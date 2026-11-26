# 메시지 · 파일 형식

ai가 만들거나 읽는 메시지와 S3 파일을 적는다. 스키마 원본은 [../contracts/messages.schema.json](../contracts/messages.schema.json)(JSON Schema 2020-12)이고, 예시는 [../contracts/examples.json](../contracts/examples.json)의 `messages` 그대로다. 파이프라인 메시지(PipelineInput · StepOutput)는 [pipeline.md](pipeline.md).

생성 모델: `uv run poe gen-models`가 스키마에서 `src/autobridge_ai/contracts/message_models.py`를 만든다. 파이썬 칸은 snake_case, JSON 칸은 camelCase 별칭이다. JSON으로 낼 때는 `model_dump(by_alias=True)`, 생략 · null을 받은 그대로 두려면 `exclude_unset=True`를 쓴다.

| 메시지 | 통로 | 만드는 쪽 → 읽는 쪽 |
|---|---|---|
| [Telemetry](#telemetry) | MQTT `autobridge/{site}/{deviceId}/telemetry` (로컬은 `autobridge_telemetry`에 직접) | 게이트웨이 → IoT 규칙 · 경보 Lambda · backend |
| [ShadowConfigDesired](#shadow-config) | Shadow `autobridge-{deviceId}` · `config` | backend → 게이트웨이 (reported는 적용한 값 그대로) |
| [CommandDesired → CommandReported](#shadow-command) | Shadow `command` | backend → 게이트웨이 → backend |
| [ShadowTwinDesired](#shadow-twin) | Shadow `twin` | backend → 가상 미터 (reported는 가상 미터가) |
| [ProfileDoc](#profiledoc) | S3 `profiles/{profileId}/v{n}/profile.json` · `jobs/{jobId}/profile.draft.json` | 파이프라인 · I4 → 게이트웨이 · 시험 · backend |

## Telemetry

게이트웨이가 설비마다 `connection.pollMs`(기본 1000ms)마다 한 건 만든다. `AUTOBRIDGE_IOT_MODE=aws`면 MQTT(QoS 0)로, `local`이면 `autobridge_telemetry`에 직접 PutItem한다(`ttl` = `tsMs`/1000 + 86400, IoT 규칙과 같은 칸).

| 칸 | 형식 | 출처 |
|---|---|---|
| `deviceId` | string | 설비 |
| `ts` · `tsMs` | UTC ISO 8601(초) · epoch ms | 읽은 시각 |
| `volt` · `curr` · `powerKw` · `energyKwh` · `pf` · `freqHz` | number | 표준 포인트 `volt_avg` · `curr_avg` · `power_active_total` · `energy_active_import` · `pf_total` · `freq` (`control.FIELDS`) |
| `alarms` | `{pf, freq, thd}` boolean | 상태 칸 30527번의 3 · 4 · 6번 비트 |
| `status` | `ok` · `out_of_range` | 포인트가 없거나 못 읽었거나 raw가 `range` 밖이면 `out_of_range` |
| `profileVersion` | int | 적용한 프로파일 버전 |

- 못 읽은 칸은 0.0이다(계약에서 null 불가). 모두 못 읽었거나 경보 칸(30527)을 못 읽으면 보내지 않는다.

```json
{
  "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
  "ts": "2026-11-21T05:03:01Z",
  "tsMs": 1763701381000,
  "volt": 220.9, "curr": 12.9, "powerKw": 2.71, "energyKwh": 1285.0, "pf": 0.95, "freqHz": 60.0,
  "alarms": {"pf": false, "freq": false, "thd": false},
  "status": "ok",
  "profileVersion": 1
}
```

## Shadow `config`

backend가 desired로 적용할 프로파일 위치와 접속 정보를 준다. 게이트웨이는 지금 적용한 것과 다르면 S3에서 ProfileDoc을 읽고(스키마 검사) Modbus 연결을 새로 연 뒤, 적용한 desired를 그대로 reported로 쓴다.

| 칸 | 설명 |
|---|---|
| `profileId` · `profileVersion` | 확정 프로파일 |
| `s3Key` | `profiles/{profileId}/v{n}/profile.json` |
| `connection` | `transport`(`modbus_tcp` · `modbus_rtu` · `bacnet_ip`) · `host` · `port` · `slaveId` · `baud` · `parity` · `deviceInstance` · `pollMs`. IoT Shadow는 null 칸을 지우므로 게이트웨이는 빠진 칸을 null로 채운 뒤 검사한다 |

- 게이트웨이가 지금 적용하는 것은 `modbus_tcp`이고 `host` · `port`가 있는 desired뿐이다. 그 밖은 적용하지 않고 기존 연결 · reported를 그대로 둔다.

```json
{
  "profileId": "prof_lselectric_gimac1000",
  "profileVersion": 1,
  "s3Key": "profiles/prof_lselectric_gimac1000/v1/profile.json",
  "connection": {
    "transport": "modbus_tcp", "host": "10.0.3.21", "port": 5020, "slaveId": 1,
    "baud": null, "parity": null, "deviceInstance": null, "pollMs": 1000
  }
}
```

## Shadow `command`

승인된 제어 명령(desired)과 실행 결과(reported). 게이트웨이는 허용 목록 · 차단 규칙을 한 번 더 검사하고, 실행 기록과 30초 만료로 같은 명령을 두 번 쓰지 않는다([features/edge-meter.md 6절](features/edge-meter.md#6-처리-규칙)).

CommandDesired:

```json
{
  "requestId": "cr_01JD3V0A2B3C4D5E6F7G8H9J0K",
  "command": {"name": "MAX DEMAND W RESET", "register": 1101, "address": 1100, "fc": 5, "value": 65280}
}
```

CommandReported — `result`는 `written` · `failed`, `readback.maxDemandW`는 다시 읽은 최대 수요전력(W, 못 읽으면 -1):

```json
{"requestId": "cr_01JD3V0A2B3C4D5E6F7G8H9J0K", "result": "written", "readback": {"maxDemandW": 0}, "at": "2026-11-21T05:31:02Z"}
```

## Shadow `twin`

가상 미터 전용. backend가 전압 · 경보 · 통신 상태를 desired로 주면 가상 미터가 1초마다 확인해 반영하고 reported를 쓴다.

| desired 칸 | 설명 |
|---|---|
| `volt` | 목표 전압 (필수) |
| `alarms` | `{pf, freq, thd}` (필수) |
| `alarmBits` | 30527번 칸 전체 값 0~65535. 있으면 `alarms`보다 우선 |
| `rampMs` | 지금 전압에서 `volt`까지 서서히 바꾸는 시간 0~600000 |
| `comm` | `normal` · `no_response`(응답을 3초 늦춰 게이트웨이 읽기 제한을 넘김) · `no_data`(답하지만 측정 칸이 모두 0). 없으면 `normal` |

reported: `{volt, alarms, alarmBits, baseVolt, appliedAt, comm}` (null 칸은 넣지 않음). `baseVolt`는 처음 전압이다.

```json
{"volt": 230.0, "alarms": {"pf": true, "freq": false, "thd": false}, "alarmBits": 8, "rampMs": 5000}
```

## ProfileDoc

연동 프로파일. 게이트웨이가 읽는 유일한 설정이다. 파이프라인 Generate가 초안을, I4가 확정본을 만든다.

| 칸 | 설명 |
|---|---|
| `schemaVersion` | `1.0` |
| `profileId` · `version` | 확정 전 초안은 `prof_{jobId}` |
| `sourceDocHash` | 원본 매뉴얼 `sha256:…` |
| `device` | `{vendor, model, kind, docVersion}` |
| `connection` | 접속 정보 (Shadow config와 같은 칸) |
| `readBlocks` | 읽기 묶음 `[시작 주소, 칸 수]` 목록. 칸 수 1~124. 묶음의 읽기 명령(fc)은 안의 포인트 `source.fc`에서 정한다 |
| `points` | 포인트 목록 (아래) |
| `siteChecks` | 현장 확인 항목 글 |
| `createdBy` · `createdAt` | 확정한 사람 · 시각(UTC) |

| Point 칸 | 설명 |
|---|---|
| `pointId` · `labelKo` · `kind` | 표준 이름(사전) · 한글 이름 · `requested` · `recommended` · `unclassified` |
| `unit` | 화면 단위 |
| `source` | `{fc, register, address, count, type, wordOrder}` — type은 `uint16` · `int16` · `uint32` · `int32` · `float32` · `float64` 등, wordOrder는 `ABCD` · `CDAB` · `BADC` · `DCBA` |
| `transform` | `{expr, inputs}` — 식은 `raw` · `giga` · 수 · `+` · `*`만 쓴 `a·raw + b·giga` 꼴. `inputs.giga`는 Giga 카운터 칸 |
| `bacnet` | `{objectType, instance, units}` |
| `confidence` | `high` · `review`(확인 필요) |
| `evidence` | `{page, row, text}` — 매뉴얼 원문 근거 |
| `access` | `read` · `write`(쓰기 명령 — 읽기 묶음에 넣지 않고, 허용 목록 검사에 씀) |
| `range` | 매뉴얼 원값 범위 `[최소, 최대]` (단위 변환 전), 없으면 `[]` |
| `requires` | 지원 조건(예: `{"model": "EX"}`) · null · 생략 |

- `requires`는 `model_dump(by_alias=True, exclude_unset=True)`로 써야 생략 · null이 받은 그대로 남는다.
- 칸별 만드는 규칙은 [features/reading.md 6-7 · 6-8 · 6-9](features/reading.md#6-7-표준화-standardize-ai-선택--정해진-보기-안에서만).

예시 (포인트 하나만):

```json
{
  "schemaVersion": "1.0",
  "profileId": "prof_lselectric_gimac1000",
  "version": 1,
  "sourceDocHash": "sha256:9f2c…",
  "device": {"vendor": "LS ELECTRIC", "model": "GIMAC1000", "kind": "elec_meter", "docVersion": "V4.4"},
  "connection": {
    "transport": "modbus_tcp", "host": "10.0.3.21", "port": 502, "slaveId": 1,
    "baud": null, "parity": null, "deviceInstance": null, "pollMs": 1000
  },
  "readBlocks": [[0, 44], [520, 16]],
  "points": [
    {
      "pointId": "energy_active_import",
      "labelKo": "누적 전력량",
      "kind": "requested",
      "unit": "kWh",
      "source": {"fc": 4, "register": 30033, "address": 32, "count": 2, "type": "float32", "wordOrder": "ABCD"},
      "transform": {
        "expr": "(raw + giga * 1e9) * 0.001",
        "inputs": {"giga": {"fc": 4, "address": 530, "type": "uint16"}}
      },
      "bacnet": {"objectType": "analog-input", "instance": 4, "units": "kilowatt-hours"},
      "confidence": "review",
      "evidence": {
        "page": 1,
        "row": 36,
        "text": "30033 32 4 순방향유효전력량 … Wh F004 R O 전력량 Read 시 Giga 카운터 값(30531)을 합산 필요"
      },
      "access": "read",
      "range": [0, 999999999.9],
      "requires": null
    }
  ],
  "siteChecks": ["두 칸 순서(SWAP) 실제 설정", "Giga 카운터 곱셈값", "CT·PT 비율 반영 여부"],
  "createdBy": "engineer-01",
  "createdAt": "2026-11-21T05:02:00Z"
}
```

## ai가 쓰는 S3 파일

버킷은 `AUTOBRIDGE_BUCKET`(운영은 infra가 넣는 데이터 버킷, 로컬 `autobridge-local`).

| 경로 | 언제 | 내용 · 읽는 쪽 |
|---|---|---|
| `pages/{docKey}/p{n}.png` · `p{n}.txt` | Inspect (PDF) | 쪽 그림(144dpi) · 쪽 글자 — backend 근거 뷰어, 수리 · 운영 Agent, I4 규칙 검사 |
| `pages/{docKey}/p{시트 번호}.txt` | Inspect (Excel) | 시트 글자(앞 3000줄) — 수리 · 운영 Agent |
| `jobs/{jobId}/extract.json` | Inspect ~ Standardize | 중간 결과(docKey · sourceKey · docHash · inspection · 쪽 글자 · 묶음별 읽기 · 대조 결과 · 포인트). ai만 읽음. 동시 쓰기는 ETag `If-Match` |
| `jobs/{jobId}/profile.draft.json` | Generate · Repair · TwinTest(고장 주입) | ProfileDoc 초안 (`autobridge_jobs.draftKey`) — I4 · 시험 |
| `profiles/{profileId}/v{n}/profile.json` | I4 | 확정 ProfileDoc. 메타데이터 `job-id`, `If-None-Match: *`로 한 번만 씀 — 게이트웨이 · backend · 정기 시험 · 운영 Agent |
| `diagnoses/{deviceId}/{ts}.png` | 운영 Agent `run_analysis(chart=true)` | Code Interpreter 그래프 — backend가 미리 서명한 주소로 보냄 |

- `docKey` · `jobId` 경로 조각은 `[A-Za-z0-9_-]`(1~128자)만 받는다(`store/s3.py`).
