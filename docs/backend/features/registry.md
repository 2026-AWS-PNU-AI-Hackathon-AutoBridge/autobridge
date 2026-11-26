# 등록부 (F1~F4)

승인된 프로파일 목록 · 판 기록을 보여 주고(F1 · F2), 같은 모델의 새 설비를 매뉴얼 없이 기존 프로파일로 연결한다(F3 · F4). 목표는 같은 모델의 두 번째 미터를 장치 인식(F3) → 기존 프로파일 연결(F4)로 1분 안에 붙이는 것이다. 요청 · 응답 칸은 [api.md](../api.md#f-등록부).

## 용어

| 용어 | 뜻 |
|---|---|
| 등록부 | `autobridge_registry`(PK `profileId` · SK `version`). ai-api I4가 승인 때 판을 하나씩 더한다 |
| 빠른 시험 | ai-api I6. 시험장 가상 미터로 프로파일을 읽어 보는 시험 `{passed, total, failed[]}` |

## 흐름

| API | 흐름 |
|---|---|
| F1 | registry Scan(모든 페이지) → `profileId`별 가장 큰 `version` 항목의 `vendor · model · docVersion` → devices Scan(`profileId`만)으로 설비 수 → regression에서 사이트의 마지막 실행 1건 |
| F2 | `profileId`로 최신순 최대 100개 판 Query → 최신 판의 `vendor · model · docVersion · memory`. `version`이 있으면 그 판의 `s3Key`(없으면 `profiles/{profileId}/v{n}/profile.json`)에서 포인트 목록 |
| F3 | `connection` 검사 → ai-api I5 `{connection}`(17초) → 응답 그대로 |
| F4 | 본문 검사(본문 읽기 · `@Valid`) → 멱등 키 → registry GetItem(profileId, version) → I6 `{profileId, version, connection}`(22초) → 통과 판정 → `DeviceProvisioner.provision` → 201 |

### F4 통과 판정 · 연결

- I6 응답의 `passed` · `total`이 int32 정수가 아니거나 `failed`가 배열이 아니면 502(설비를 만들지 않음).
- `total = 0`이거나 `passed ≠ total`이거나 `failed`가 비어 있지 않으면 409(아무것도 쓰지 않음).
- 통과하면 `DeviceProvisioner`가 (1) devices `attribute_not_exists(deviceId)` PutItem → (2) IoT 끝점이 있을 때만 `CreateThing autobridge-{deviceId}`(이미 있으면 성공) → (3) config Shadow desired. (2) · (3)이 실패하면 방금 만든 설비 항목을 지우고 500.

### F1 `lastRegression`

사이트의 마지막 RegressionRun `{ts, passRate}`를 그대로 쓴다. 실행이 없거나 그 프로파일의 첫 판 `createdAt`보다 앞이면 null.

## 저장

| 저장소 | backend가 하는 일 |
|---|---|
| `autobridge_registry` | 읽기 (Scan · Query · GetItem) |
| `autobridge_devices` | F1 수 세기 Scan, F4 PutItem: `deviceId · name · site · floor`(요청) `· vendor · model`(등록부 판에서) `· transport · profileId · profileVersion · fromCache=false` |
| `autobridge_regression` | 읽기 (PK `site` · SK `ts`, 최신 1건) |
| S3 | F2: 확정 프로파일 읽기 |
| IoT | F4: Thing, config Shadow desired `ShadowConfigDesired {profileId, profileVersion, s3Key, connection}` (`s3Key`는 등록부 칸, 없으면 규칙 경로. `connection`은 요청 8칸 그대로) |

## 규칙

- F4 본문 검사(계약 DeviceCreate의 필수 칸 · 자료형): `profileId` · `name` · `floor`는 글자(null 불가, 빈 글 허용), `version`은 int32 정수. 빈 `profileId`는 DynamoDB 키가 될 수 없어 404로 본다. `connection` 규칙은 [api.md](../api.md#접속-칸-connection-규칙). 타입이 틀리거나 범위 밖 정수면 등록부 조회 · I6 전에 400이다([요청 검사](../conventions.md#요청-검사)).
- F4 `site`는 비어 있으면 400이다(`@NotBlank`). 새 설비의 `site`가 되고, 설비 목록 C1 · 제어 목록 E3이 읽는 GSI `bySite`의 키라서 빈 값을 받으면 안 된다. 화면은 설정 사이트를 보낸다.
- null 칸은 I5 · I6에 null 그대로 넘긴다(modbus_rtu는 `host` · `port`, bacnet_ip는 `slaveId`가 null일 수 있음).
- F4는 관리자만, CSRF 헤더 · `Idempotency-Key` 필수.
- I5 · I6는 비용이 드는 호출이라 자동 재시도하지 않는다.

## 실패

| 상황 | 응답 |
|---|---|
| 본문 칸 틀림 · 멱등 키가 UUID 아님 · F2 `version`이 1 이상 정수가 아님 | 400 `VALIDATION_FAILED` |
| F2 프로파일 · 판 · 프로파일 파일 없음, F4 그 판 없음 | 404 `NOT_FOUND` |
| F4 빠른 시험 실패 · 같은 deviceId가 이미 있음 | 409 `CONFLICT` |
| F3 I5가 409 `DEVICE_OFFLINE` | 409 `DEVICE_OFFLINE` |
| I5 · I6가 준 `VALIDATION_FAILED` · `REVIEW_NOT_DONE` · `CONFLICT` · `NOT_FOUND` Problem | 같은 상태 · code ([ai-api 오류 규칙](../conventions.md#ai-api에서-넘어오는-오류)) |
| ai-api의 그 밖의 4xx · 5xx · 연결 실패 · I6 응답 모양 틀림 | 502 `UPSTREAM_AI_FAILED` |
| ai-api 읽기 한도 초과 (I5 17초 · I6 22초) | 504 `UPSTREAM_TIMEOUT` |
| Thing · Shadow 실패 | 500 `INTERNAL` (설비 항목을 지움, 같은 키로 다시 시도 가능) |

## 클래스

| 클래스 | 하는 일 |
|---|---|
| `registry/RegistryController` | F1~F4 경로 (F4는 `IdempotentRequests`로 감쌈, 관리자 검사는 `auth/SecurityConfig`) |
| `registry/RegistryService` | 목록 묶기 · 상세 · I5 전달 · F4 요청 record(`DeviceCreate`) · I6 · 통과 판정 |
| `registry/RegistryRepository` | registry Query · GetItem · Scan, devices 수 세기, regression 마지막 1건 |
| `device/DeviceProvisioner` | 설비 PutItem → Thing → config Shadow (B3과 공용) |
| `device/ConnectionSettings` | `connection` 여덟 칸 record (A4 · F3 · F4 공용) |

## 한도 · 알려진 한계

- F1은 registry · devices를 Scan한다(GSI 없음). 프로파일 · 설비가 수십 개 규모를 전제로 한다.
- RegressionRun은 사이트 단위라 F1 `passRate`는 그 실행 전체의 통과율이다. 프로파일별 통과 여부는 F1 계약에 칸이 없어 보내지 않는다.
- F4 뒤 설비 항목만 있고 Thing · Shadow가 없는 상태는 지우기로 되돌리지만, 지우기도 실패하면 설비 항목이 남는다.

## 시험

| 시험 | 확인하는 것 |
|---|---|
| `registry/RegistryServiceTest` | F2 요약 · 판의 포인트, F3 I5 호출, F1 최신 판 · 설비 수 · 정기 시험(프로파일이 생기기 전 실행은 null), F4 I6 요청 · 설비 · config 칸, 빠른 시험 실패 409 · I6 응답 모양 틀림 502 · 판 없음 404 · 틀린 본문은 서비스에 닿기 전에 400 |
| `device/DeviceProvisionerTest` | 조건부 PutItem, 메모리 모드 Thing 안 만듦, IoT 모드 ResourceAlreadyExists 성공 · Shadow 실패 시 설비 항목 지움, 이미 있는 설비 409 |
| `registry/RegistryResponseContractTest` (contract) | F1~F4 응답을 공개 계약으로, I5 · I6 요청을 내부 계약으로, I5의 409 `DEVICE_OFFLINE`이 F3 409 Problem으로 바뀌는지(가짜 HTTP 서버) |
