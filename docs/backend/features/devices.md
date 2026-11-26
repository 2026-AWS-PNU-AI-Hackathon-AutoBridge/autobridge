# 설비 · 가상 미터 (C1~C7 · E7)

현장 설비의 상태 · 값 · 기록을 보여 주고, 시연용 가상 미터를 조작하거나 고장을 넣어 수리 흐름을 시작한다. 요청 · 응답 칸은 [api.md](../api.md#c-설비--가상-미터). 게이트웨이 · 가상 미터 자체는 ai 쪽이다 — [../../ai/README.md](../../ai/README.md). 등록부로 설비를 만드는 F3 · F4는 [registry.md](registry.md).

## 용어

| 용어 | 뜻 |
|---|---|
| telemetry | 게이트웨이가 1초마다 보내 `autobridge_telemetry`에 쌓이는 측정 메시지 |
| `lastSeen` | 설비의 마지막 telemetry `tsMs` |
| 가상 미터 | `AUTOBRIDGE_METER_DEVICES`(쉼표 deviceId 목록)에 있는 설비. `*`는 모든 설비(로컬 전용). C4 · C7 · E4는 이 설비에만 쓴다 |
| twin Shadow | Thing `autobridge-{deviceId}`의 named Shadow `twin`. backend가 desired를 쓰고 가상 미터가 reported로 답한다 |
| 확정 프로파일 | `profiles/{profileId}/v{n}/profile.json` |

## 흐름

| API | 흐름 |
|---|---|
| C1 | GSI `bySite` 쿼리(모든 페이지, `site` 파라미터 또는 설정 사이트) → 설비마다 telemetry를 `tsMs` 내림차순 1건 → `DeviceStatus.of` → Device 칸 + `location` · `alarmAck` |
| C2 | 설비 존재 확인 → 최신 telemetry 1건을 계약 `Reading` 칸으로(`ttl` · `tsMs` 같은 저장 칸은 빠짐), `deviceId` 추가 |
| C3 | `point` · `range` 검사 → 설비 존재 확인 → `tsMs >= 지금 − 범위` 쿼리(모든 페이지, `tsMs`와 그 칸만) → `30m`은 10초, `24h`는 1분 구간 평균 |
| C4 | 설비 · 가상 미터 확인 → 입력 검사 → twin Shadow 읽기 → 쓸 값 결정 → desired 다섯 칸 쓰기 → `{desired, reported}` |
| C5 | 멱등 키 → 설비 → 고장 종류 → 확정 프로파일 확인 → S3 `CopyObject`로 `jobs/{jobId}/profile.draft.json` → `fault_test` 작업(queued) PutItem → 파이프라인 `{jobId, entry: "twin_test", fault: {type}, deviceId}` → 202 |
| C6 | 입력 검사 → devices `location` SET (`attribute_exists(deviceId)`) |
| C7 | 설비 · 가상 미터 확인 → twin Shadow 읽기 → desired(없으면 지금 값) · reported |
| E7 | 멱등 키 → `note` 검사 → devices `alarmAck` = `{by: 세션 사용자, at: 서버 시각, note}` SET |

### 설비 상태

위에서부터 먼저 맞는 것이다(`device/DeviceStatus`).

| status | 조건 |
|---|---|
| `offline` | `lastSeen`이 없거나 15초 넘음 |
| `alarm` | 마지막 telemetry의 `alarms` 중 하나가 `true` |
| `delayed` | `lastSeen`이 5초 넘음 |
| `online` | 그 밖 |

### C4 쓸 값 결정

| 칸 | 결정 |
|---|---|
| `volt` | 요청 수(음수 · 첫 계측 전에도) → 없거나 null이면 앞 desired 전압 → 그것도 없으면 계측 전압(twin reported, 없으면 최신 telemetry) → 모두 없으면 409 |
| `alarmBits` | 요청 값 → 없으면 앞 desired `alarmBits` → 없으면 앞 desired `alarms`에서 만든 값 → 0 |
| `alarms` | `alarmBits`의 비트 3(pf) · 4(freq) · 6(thd) |
| `rampMs` | 요청 값, 없으면 0 |
| `comm` | 요청 값 → 앞 desired → `normal` |
| `reset: true` | 전압 = twin reported `baseVolt`(없으면 409), 비트 0, `comm` = `normal` |

IoT Shadow는 desired를 합쳐 저장하므로, 앞서 쓴 칸이 남지 않게 다섯 칸을 늘 함께 쓴다.

### Shadow 모드

| 조건 | 동작 |
|---|---|
| `AUTOBRIDGE_IOT_ENDPOINT` 있음 | IoT Core `UpdateThingShadow` · `GetThingShadow` |
| 없고 `AUTOBRIDGE_EDGE_URL` 있음 | 게이트웨이 `/local/shadow` HTTP (`X-Internal-Token`) |
| 둘 다 없음 | 프로세스 메모리 (시험 · 혼자 띄울 때) |

## 저장

| 저장소 | backend가 하는 일 |
|---|---|
| `autobridge_devices` | 읽기 (C1 · C2 · C3 · C4 · C5 · C7), `location`(C6) · `alarmAck`(E7)만 SET. 설비 항목은 B3 · F4가 만든다(`site`는 A4 `device.site` 또는 F4 `site`) |
| `autobridge_telemetry` | 읽기 |
| `autobridge_jobs` | C5: `jobId · site · type=fault_test · status=queued · step · progress · device{name, site, floor, deviceId} · deviceId · fault{type} · draftKey · createdAt · updatedAt`, 시작 실패 시 `failed` · `error` |
| S3 | C5: 확정 프로파일 → `jobs/{jobId}/profile.draft.json` 복사. TwinTest가 사본에 고장을 넣고 수리 단계가 같은 키에 덮어쓴다. 확정 프로파일은 바뀌지 않는다 |
| IoT | twin Shadow desired 쓰기 · 읽기 |

## 실패

| 상황 | 응답 |
|---|---|
| 설비 없음 · C2 telemetry 없음 | 404 `NOT_FOUND` |
| C3 `point` · `range` 틀림, C4 칸 규칙, C5 `type` 틀림, C6 칸 규칙, E7 `note` 틀림 | 400 `VALIDATION_FAILED` |
| C4 · C7 가상 미터 아님 (빈 설정 포함) · 쓸 전압 없음 · `reset`인데 `baseVolt` 없음 · C7 값 없음 | 409 `CONFLICT` (desired를 쓰지 않음) |
| C5 설비에 확정 프로파일 없음 · 프로파일 파일 없음 | 409 `CONFLICT` (작업을 만들지 않음) |
| Shadow 호출 실패 | 500 `INTERNAL` |
| C5 파이프라인 시작 실패 | 502 `UPSTREAM_AI_FAILED`(운영) · 로컬 I7은 [ai-api 오류 규칙](../conventions.md#ai-api에서-넘어오는-오류)(3초 초과 504), 작업은 `failed` |

## 클래스

| 클래스 | 하는 일 |
|---|---|
| `device/DeviceController` | C1 · C2 · C3 · C6 · E7 경로 (E7은 `IdempotentRequests`로 감쌈) |
| `device/DeviceService` | 목록 · 최신 값 · 기록 평균 · 위치 · 경보 확인 |
| `device/DeviceStatus` | online · delayed · offline · alarm 계산 |
| `device/DeviceRepository` | devices · telemetry 쿼리, `location` · `alarmAck` SET |
| `device/Device` · `DeviceViews` · `DeviceRequests` · `Telemetry` | 저장 항목 · 응답 · 요청 record |
| `device/TwinController` · `device/TwinService` · `device/Twin` | C4 · C7 경로, twin desired 쓰기 · TwinState |
| `testrun/FaultTestController` · `testrun/FaultTestService` | C5 경로(`IdempotentRequests`로 감쌈), 프로파일 사본 · `fault_test` 작업 시작 (`job/JobLauncher` · `PipelineStarter`) |
| `device/DeviceProvisioner` · `device/ConnectionSettings` | 설비 연결(B3 · F4 — [registry.md](registry.md)), 접속 칸 |
| `aws/ShadowClient` | named Shadow(`config` · `command` · `twin`) 읽기 · desired 쓰기, 세 가지 모드 |
| `aws/AwsClients` | `IotDataPlaneClient`(Shadow) · `IotClient`(CreateThing) 등 SDK 클라이언트 |

## 한도

- C1은 설비마다 telemetry 쿼리 1번(설비 수만큼). 조회 주기 10초.
- C3 `24h`는 설비 하루치(최대 약 86,400항목)를 읽어 1,440점 이하로 줄인다. 읽는 칸은 `tsMs`와 그 값뿐이지만 읽기 비용은 항목 전체 크기로 든다. 같은 설비 · 포인트는 30초 동안 결과를 다시 쓴다.
- C5는 AI 요청 수 한도를 받는다.

## 알려진 한계

- 계약 Device · TwinState에 가상 미터 여부 칸이 없어 `AUTOBRIDGE_METER_DEVICES` 설정으로 판단한다. 이 값이 비어 있으면 C4 · C7은 모든 설비에 409다.
- C5 작업에는 원래 연동 작업의 `doc`을 넣지 못한다(설비 · 등록부에 출처 작업 칸이 없음).
- offline 판정은 게이트웨이가 쓴 `tsMs`와 서버 시계를 비교한다(게이트웨이 NTP 필요).
- C1을 `site` 없이 부르면 설정 사이트 설비만 나온다. 다른 `site`로 승인 · 연결된 설비는 그 `site`를 줘야 보인다.

## 시험

| 시험 | 확인하는 것 |
|---|---|
| `device/DeviceStatusTest` | 5초 · 15초 경계, 경보, lastSeen 없음 |
| `device/DeviceServiceTest` | C1 상태 · latest 계산, C2 저장 칸 제거 · telemetry 없음 404, C3 원래 값 · 구간 평균, C6 · E7 요청 검사, 저장된 location · alarmAck 모양 확인 |
| `testrun/FaultTestServiceTest` | C5 프로파일 복사 · 프로파일 없음 409 · 계약 고장 종류만 받음 |
| `device/TwinServiceTest` | desired 다섯 칸 · 비트 유지 · ramp · reset · comm · 음수 · 첫 계측 전 · null이면 앞 값 유지 · 유지할 전압 없음 409 · `*` · 가상 미터가 아님 409 · 입력 400 |
| `aws/ShadowClientTest` | 메모리 Shadow 합치기 · null 칸 지우기 · Shadow 이름 검사 |
| `device/DeviceResponseContractTest` · `device/DeviceExtrasContractTest` (contract) | C1~C7 · E7 응답을 계약 스키마로 |
