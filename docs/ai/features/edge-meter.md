# 게이트웨이 · 가상 미터 (Modbus · MQTT · Shadow)

- 관련 문서: [backend](../../backend/README.md) (설비 · 제어 승인) · HTTP 경로 [api.md "게이트웨이 HTTP"](../api.md#게이트웨이-http-edge-gateway8090) · 메시지 [messages.md](../messages.md)
- 한 줄 요약: 게이트웨이는 승인된 프로파일대로 미터를 읽어 Telemetry를 보내고 승인된 명령만 쓴다. 가상 미터는 GIMAC1000을 흉내 내는 Modbus 서버다.
- 기준값: `edge/gateway.py`(`DEVICE_SCAN_S` · `TIMEOUT_S` · `RESEND_S` · `COMMAND_TTL_S` · `JOURNAL_SIZE` · `READBACK_POINT` · `NO_READBACK`) · `edge/publish.py`(`TOPIC` · `TTL_S`) · `edge/shadows.py`(`CLIENT_ID`) · `control.py`(`FIELDS` · `BLOCKED` · `BLOCKED_COILS`) · `meter/main.py`(`CLIENT_ID` · `NO_RESPONSE_S`) · `twin/meter_model.py`(칸 배치 · `IDENTITY` · `COMMS`)

## 0. 한눈에 보기

| | 게이트웨이 (`edge/`) | 가상 미터 (`meter/main.py`) |
|---|---|---|
| 입력 | config Shadow → S3 ProfileDoc · Modbus 응답 · command Shadow | Modbus 요청 · twin Shadow |
| 출력 | Telemetry (IoT: MQTT / 로컬: `autobridge_telemetry`) · command reported | Modbus 응답 (값은 `MeterModel`) · twin reported |
| 주기 | 설비마다 `connection.pollMs` (기본 1000) | 요청마다, twin은 1초마다 |
| AI 호출 | 없음 | 없음 |

## 1. 용어

- **config Shadow**: Thing `autobridge-{deviceId}`의 named Shadow `config`. backend가 desired로 프로파일 위치 · 접속 정보를 준다.
- **command Shadow**: 같은 Thing의 `command`. 승인된 제어 명령.
- **twin Shadow**: `twin`. 가상 미터 전압 · 경보 · 통신 상태.
- **실행 기록**(`CommandJournal`): 쓰기를 시작한 명령의 requestId 목록.

## 2. 흐름

설비마다 한 번에 명령 처리 → 폴링 순서로 돈다(명령이 폴링에 밀리지 않게).

1. **설비 목록**: `autobridge_devices`를 GSI `bySite`(site = `AUTOBRIDGE_SITE`)로 읽는다. `DEVICE_SCAN_S`(30초)마다 다시, 페이지가 끝날 때까지 이어 읽는다. 로컬은 config Shadow가 들어온 설비도 더한다.
2. **config 적용**: config desired(`ShadowConfigDesired`)가 지금 적용한 것과 다르면 S3 `s3Key`에서 ProfileDoc을 읽고(스키마 검사) Modbus 연결을 새로 연다. 적용한 desired를 그대로 config reported로 쓴다. 접속 주소는 config Shadow의 `connection`을 쓴다. 형식이 틀리거나 `transport`가 `modbus_tcp`가 아니거나 host · port가 없으면 적용하지 않고 기존 연결 · reported를 그대로 둔다.
3. **지원 조건**: `requires`(예: `{"model": "EX"}`)가 있는 포인트가 있으면 처음 읽을 때 장비 모델을 확인한다 — 41001번(3번 명령 1000) bit0 = EX, 아니면 `basic`. 맞지 않는 포인트는 읽지 않고, readBlocks도 fc마다 그 칸을 빼고 다시 나눠 미지원 칸에 요청이 나가지 않는다. 모델을 확인하지 못하면 `requires`가 있는 포인트는 모두 건너뛴다(다음 폴링에 다시 확인).
4. **명령**: command desired(CommandDesired)에 새 `requestId`가 오면(reported의 requestId와도 다를 때만) 쓰지 않을 이유를 본다.

   | 쓰지 않는 경우 | 결과 |
   |---|---|
   | 허용 목록 밖 (6절) | `failed` |
   | 실행 기록에 이미 있음 (쓰기를 시작한 뒤 재시작) | `failed` |
   | desired를 쓴 지 `COMMAND_TTL_S`(30초)가 지남 — backend가 30초 뒤 실패로 닫음 | `failed` |
   | 형식이 틀린 desired | 실행 · 응답 없이 로그만 |

   통과하면 실행 기록에 남긴 뒤 5번 명령으로 코일 켜기(0xFF00) → 프로파일의 `max_demand_w`를 다시 읽음(모델이 지원하지 않으면 읽지 않고 `failed`) → reported(CommandReported: `result` = `written` · `failed`, `readback.maxDemandW`, `at`). 결과는 Shadow reported에서 같은 requestId가 확인될 때까지 `RESEND_S`(2초)마다 다시 보낸다. 그동안 다시 쓰거나 새 명령을 받지 않는다. 다시 읽은 값의 판단은 backend(E3)가 한다.
5. **폴링**: `read_points`(readBlocks 묶음 → 포인트별 transform · Giga 합산)로 읽고(`access=write`는 빼고), 30527번 상태 칸(4번 명령 526)에서 경보 비트를 읽는다.
6. **발행**: Telemetry를 만들어(생성 모델로 검사) 보낸다. `AUTOBRIDGE_IOT_MODE=aws`면 MQTT `autobridge/{site}/{deviceId}/telemetry`(QoS 0). `local`이면 IoT 규칙 대신 `autobridge_telemetry`에 직접 PutItem(`ttl` = tsMs/1000 + 86400, `attribute_not_exists(tsMs)`)하고, 경보 비트가 켜졌거나 범위를 벗어나면 경보 처리(`pipeline/alert.handler`)를 별도 스레드로 부른다(앞 처리가 돌고 있으면 건너뜀).

## 3. 데이터 모양

- Telemetry 칸 ← 표준 포인트 (`control.FIELDS`): `volt` ← `volt_avg` · `curr` ← `curr_avg` · `powerKw` ← `power_active_total` · `energyKwh` ← `energy_active_import` · `pf` ← `pf_total` · `freqHz` ← `freq`. `alarms`는 30527번 3 · 4 · 6번 비트(pf · freq · thd), `profileVersion`은 적용한 프로파일 버전, `ts`는 초 단위 UTC · `tsMs`는 ms.
- `status`: 모두 범위 안이면 `ok`. 포인트가 없거나 못 읽었거나 raw가 `range` 밖이면 `out_of_range`(`range`가 빈 배열이면 범위 검사 생략). 못 읽은 칸은 0.0(계약에서 `pf` · `freqHz`가 null 불가).
- 보내지 않는 경우: 모두 못 읽음(`offline` — backend가 lastSeen으로 판단), 30527번 경보 칸을 못 읽음(정상 경보로 꾸며 보내지 않음). 경보 값 0을 읽으면 정상으로 보낸다.
- Shadow(IoT · 로컬 사본 모두)는 null 칸을 지운다. config desired의 connection에서 null 허용 칸(host · port · slaveId · baud · parity · deviceInstance)이 빠져 오면 null로 본다.

## 4. 모듈 · 실행 환경

### 게이트웨이

| 파일 | 하는 일 |
|---|---|
| `edge/main.py` | 프로세스 진입점 `python -m autobridge_ai.edge.main`. HTTP :8090(`/health` · `/identify` · `/local/shadow`, FastAPI · uvicorn)과 폴링 스레드 |
| `edge/gateway.py` | `Gateway` — 설비 목록 · config 적용 · 폴링 · 명령 실행 · `CommandJournal` |
| `edge/shadows.py` | Shadow 사본 — 로컬 `Shadows`(메모리 · 파일) / AWS `IotShadows`(MQTT) · MQTT 연결 |
| `edge/publish.py` | 발행 — `MqttTelemetry` / `DynamoTelemetry` · `LocalAlert` |
| `control.py` | 허용 · 차단 규칙 · Telemetry 칸 (운영 Agent · 경보 Lambda와 공유) |

- 어댑터는 시험장과 같은 `twin/adapter.read_points`를 쓴다.
- HTTP 경로 · 모양: [api.md "게이트웨이 HTTP"](../api.md#게이트웨이-http-edge-gateway8090). 운영에서는 토큰이 없으면 시작하지 않고 `/docs` · `/openapi.json`을 닫는다.
- `/identify`: Modbus 43번(0x2B/0x0E)으로 vendor · model · version을 읽는다(대기 2초). 운영에서는 사설 · 루프백 주소와 `AUTOBRIDGE_IDENTIFY_PORTS`(기본 502 · 5020)의 포트만 접속한다(아니면 400).
- 로컬 Shadow: `AUTOBRIDGE_LOCAL_SHADOW_FILE`이 있으면 그 파일에, 실행 기록은 같은 폴더 `commands.json`에 남는다. 없으면 메모리라 게이트웨이가 다시 뜨면 backend가 다시 써야 한다.
- IoT 접속(`AUTOBRIDGE_IOT_MODE=aws`): MQTT over WebSocket + SigV4(`awsiotsdk`, 기본 자격 증명 체인 = Fargate 작업 역할, client ID `autobridge-edge`, 끝점 `AUTOBRIDGE_IOT_ENDPOINT`).
  - `$aws/things/{thing}/shadow/name/{name}/update/documents` · `get/accepted`를 구독하고, 받은 상태로 사본을 통째로 바꾼다. Shadow 문서 `version`이 이미 받은 것보다 작거나 같으면 버린다.
  - 두 구독과 첫 `get`을 모두 시작한 뒤에만 구독한 것으로 기록하고, 실패하면 다음 주기에 다시 한다.
  - 새 세션으로 다시 연결되면(`session_present=False`) 모두 다시 구독하고 `get`으로 끊긴 동안 바뀐 상태를 받는다.
  - reported는 `update`로 발행하고, 사본은 Shadow가 `update/documents`로 확인할 때만 바뀐다.

### 가상 미터

- `python -m autobridge_ai.meter.main` — pymodbus Modbus TCP 서버, 포트 `AUTOBRIDGE_METER_PORT`(기본 5020, 0.0.0.0). 값은 `twin/meter_model.py`가 내며 시험장과 같은 코드다. 칸 배치는 [twin-test.md 3-1](twin-test.md).
- 장치 식별: Modbus 43번 기본 객체 0 `LS ELECTRIC` · 1 `GIMAC1000` · 2 `virtual-1.0`.
- twin Shadow: 1초마다 desired를 확인해 바뀐 때만 반영하고 reported를 쓴다.
  - desired: `volt`(목표 전압) · `rampMs`(그 시간 동안 곧게 바꿈, 읽는 순간 값) · `alarms` · `alarmBits`(30527번 칸 전체 값 0~65535, 있으면 alarms보다 우선) · `comm`.
  - `comm`(desired가 같아도 늘 맞춤): `normal` · `no_response`(응답을 `NO_RESPONSE_S` 3초 늦춰 게이트웨이 읽기 제한을 넘김) · `no_data`(답은 하지만 측정 칸이 모두 0).
  - reported: `{volt, alarms, alarmBits, baseVolt(처음 전압 — backend reset이 이 값으로 되돌림), appliedAt, comm}` (null 칸은 넣지 않음).
- 따라갈 Shadow (`build_shadow`):
  - `AUTOBRIDGE_IOT_MODE=local`: 게이트웨이 `GET /local/shadow?name=twin`(목록)으로 desired를 읽고 `POST /local/shadow?…&name=twin`에 reported를 쓴다(`AUTOBRIDGE_EDGE_URL` · 토큰).
  - `aws`: IoT Shadow `autobridge-{deviceId}` · `twin`을 구독한다(client ID `autobridge-meter`). 미터 정책이 `autobridge-*` twin 주제만 허용해 와일드카드 구독을 못 하므로 `AUTOBRIDGE_METER_DEVICES`(쉼표)로 설비를 받는다. `*`면(로컬 전용) `autobridge_devices` bySite 설비를 30초마다 다시 읽어 따라간다.
- 미터는 하나라, 여러 설비가 twin desired를 가지면 가장 최근에 바뀐 desired를 넣고 desired가 있는 설비마다 같은 reported를 쓴다. reported가 이미 같으면 다시 쓰지 않는다.
- 시험용 `MeterServer`는 별도 스레드에서 임의 포트로 띄운다.

## 5. 계약

- 메시지: Telemetry(MQTT · 로컬 테이블) · CommandDesired(읽음) → CommandReported(씀) · ShadowConfigDesired(config desired · reported) · ShadowTwinDesired(twin) — [messages.md](../messages.md). 읽는 것: S3 `profiles/{profileId}/v{n}/profile.json`.
- 테이블: `autobridge_telemetry`는 로컬에서만 쓴다(IoT 규칙과 같은 칸 = Telemetry 칸 + ttl). `autobridge_devices`는 읽기만.
- 게이트웨이는 config desired를 `edge`의 손 모델(`ShadowConfigDesired` · `ShadowConnection`)로 읽고, 계약 시험이 손 모델이 계약 예시를 받는지 확인한다.
- 게이트웨이 HTTP는 계약 파일 범위 밖이라 [api.md](../api.md#게이트웨이-http-edge-gateway8090)가 기준이다.

## 6. 처리 규칙

- 값 해석은 프로파일의 transform만 따른다.
- 쓰기 허용(`control.allowed`): 5번 명령 · 값 0xFF00(65280) · 프로파일에 같은 address · register의 `access=write` 5번 포인트가 있고, 그 포인트가 차단 목록 밖일 때만 쓴다.
- 차단(`control.blocked`): 요청 이름만 보지 않는다. 맞는 포인트의 `pointId` · `labelKo` · 근거 글에 `WH RESET`(`BLOCKED`, 밑줄 · 공백 무시)이 있거나 칸 주소가 Wh RESET 코일(`BLOCKED_COILS`)이면 거절한다. 이름을 바꾼 요청도 막힌다.
- 쓰기 포인트가 없는 프로파일은 읽기 전용이다. backend가 승인(E4) 때 먼저 같은 규칙으로 검사하고, 게이트웨이가 한 번 더 막는다.
- 다시 읽는 포인트(`max_demand_w`)가 없거나 못 읽으면 `readback.maxDemandW = -1`(`NO_READBACK`)이고, 쓰기가 됐더라도 `result=failed`다(확인하지 못한 쓰기를 성공으로 알리지 않음).

## 7. 실패 · 재시도

- 프로파일을 못 읽거나 스키마가 틀리면 지금 적용 중인 것을 그대로 두고 다음 주기에 다시 본다.
- Modbus 응답 제한 `TIMEOUT_S` 1초, 읽기는 재시도 없음(다음 주기가 재시도). 한 설비의 오류는 로그만 남기고 다른 설비는 계속 돈다.
- 쓰기는 같은 requestId를 다시 실행하지 않는다: 실행 기록(최근 `JOURNAL_SIZE` 200개)과 reported의 requestId로 확인하고, 실행 기록 파일이 없는 환경에서도 30초 만료 검사가 재시작 뒤 늦은 실행을 막는다.

## 8. 시간 한도

- 폴링 `pollMs`(기본 1000 ms) · Modbus 응답 1초 · `/identify` 2초(I5 15초 안) · 설비 목록 30초마다 · 명령 만료 30초.
- MQTT 발행은 설비당 1초 1건(QoS 0).

## 9. 시험

- `tests/integration/twin/test_edge_gateway.py`: 가상 미터(임의 포트) + moto(S3 · DynamoDB)로 config → 폴링 → `autobridge_telemetry`(스키마 · 경보 비트 · ttl · 상태). 명령: 쓰기 → 다시 읽기 → reported 스키마, 읽기 전용 · 차단(이름을 바꾼 Wh RESET 포함) · 끄는 값 · 같은 requestId · 실행 기록 · 만료 명령은 쓰지 않음, 다시 읽지 못하면 `failed`, 지원하지 않는 다시 읽기 포인트, reported 발행 실패 뒤 재전송(5번 명령은 한 번만). IoT: 가짜 MQTT로 주제 · 구독 재시도 · 다시 연결 뒤 재구독 · 옛 version 버림. 지원 조건 · `modbus_rtu` · `bacnet_ip` 거절 · 경보 칸만 못 읽을 때.
- `tests/integration/twin/test_edge_http.py`: `/health` · `/identify`(꺼지면 409, 운영 주소 · 포트 제한) · `/local/shadow`(쓰기 · 읽기 · 이름 검사 · aws에서 404) · 내부 토큰.
- `tests/integration/twin/test_twin_link.py`: 게이트웨이를 실제 HTTP로 띄우고 twin desired → 가상 미터 값 · reported, 가장 최근 desired, 게이트웨이가 없어도 미터가 멈추지 않음, IoT 가짜 MQTT.
- `tests/integration/twin/test_meter_comm.py` · `test_meter_server.py` · `test_shadow_identify.py`: 통신 상태 · 서버 · 장치 식별.
- `tests/unit/test_edge_telemetry.py` · `test_adapter_blocks.py` · `test_control_notify.py`: Telemetry · 묶음 나누기 · 허용 · 차단 규칙.
- 실제 IoT Core 연결은 자동 시험하지 않는다.

## 10. 알려진 한계

- 최대 수요전력은 매뉴얼 2쪽 30147번 "MAX 디멘드 유효전력"(W, EX 전용)이다. 표준 이름 `max_demand_w`(화면 단위 kW)로 표준화되고, 게이트웨이가 1101번 MAX DEMAND W RESET 뒤 이 포인트를 다시 읽어 W로 알린다.
- 계약 `CommandReported.readback.maxDemandW`와 `Telemetry.pf` · `freqHz`는 null을 받지 않아 못 읽으면 -1 · 0.0으로 채우고 `result` · `status`로 알린다.
- 운영에서 가상 미터는 `AUTOBRIDGE_METER_DEVICES`에 적은 설비의 twin만 따라간다. 새 가상 미터 설비는 이 값에 더해 다시 배포해야 한다.
- 장치 식별(43번)을 실제 GIMAC이 지원하는지는 매뉴얼에 없어 가상 미터 기준이다.
