# 데이터 모델

AutoBridge가 쓰는 DynamoDB 테이블 16개의 키 · 인덱스 · 칸 소유(누가 쓰는지)와 상태 전이를 정리한다. backend · ai가 함께 따르는 규칙이다.

- 키 · GSI · TTL 정의 원본: [`../contracts/dynamodb-tables.json`](../contracts/dynamodb-tables.json) (일부 테이블은 `attributes`로 칸 설명)
- 칸 모양(응답 · 메시지): [`../contracts/openapi.public.json`](../contracts/openapi.public.json) · [`../contracts/messages.schema.json`](../contracts/messages.schema.json)
- 계약 파일 안내: [../contracts/README.md](../contracts/README.md)

## 1. 공통 규칙

| 규칙 | 내용 |
|---|---|
| 테이블 이름 | `AUTOBRIDGE_TABLE_PREFIX`(기본 `autobridge_`) + 이름. 로컬은 compose의 `seed`가 같은 정의로 만든다 |
| 칸 이름 | API와 같은 camelCase |
| 새 항목 | `attribute_not_exists(<키>)` 조건 `PutItem` — 처음 만들 때만 항목 전체를 쓴다 |
| 있는 항목 | `UpdateItem SET`으로 **자기 칸만** 바꾼다. 두 서비스가 같은 항목을 쓰면 칸을 나눠 가진다(2절) |
| 상태 변경 | 지금 상태를 조건으로 건다(`status = :from`). 조건 실패는 API에서 409 `CONFLICT` |
| 시각 | ISO 8601 UTC. 정렬 키로 쓰는 시각은 쓰는 쪽과 읽는 쪽이 같은 형식을 써서 글자순 = 시간순이 되게 한다(4절) |
| 복합 정렬 키 | `autobridge_traces` · `autobridge_audit` · `autobridge_notifications`의 정렬 키 속성 이름은 모두 `sk` |
| backend 읽기 | 항목을 `aws/DynamoJson`으로 JSON 트리 → record로 바꿔 읽는다. 응답에는 계약 칸만 보내고(`site` · `sk` · `ttl` 같은 저장용 칸은 빠짐), 칸이 없거나 null이면 계약 기본값을 준다 |

## 2. 테이블 · 키 · 칸 소유

"Spring"은 backend, "AI"는 ai 쪽(파이프라인 Lambda · ai-api · 운영 Agent · 게이트웨이 · 측정 스크립트)이다.

| 테이블 | 키 · 인덱스 | TTL | 쓰는 쪽 | 읽는 쪽 |
|---|---|---|---|---|
| `autobridge_jobs` | PK `jobId` · GSI `byRecent`(PK `site`, SK `jobId`) | — | Spring: 만들기 · `executionId` · `reviewLeft` · `device.deviceId` · `status`(queued→failed, review→approved) · `siteChecks` / AI: 그 밖의 진행 칸 | Spring · AI |
| `autobridge_job_logs` | PK `jobId` · SK `seq`(`0001`부터 4자리) | 7일 | AI | Spring (최근 50줄) |
| `autobridge_job_points` | PK `jobId` · SK `pointId` | — | AI: 만들기 · 매핑 칸 / Spring: `reviewStatus` · `reviewNote` · `editedChanges`만 | Spring · AI |
| `autobridge_traces` | PK `jobId` · SK `sk`(`a{attempt}#{seq}`) | 7일 | AI (수리 Agent · 운영 Agent) | Spring |
| `autobridge_devices` | PK `deviceId` · GSI `bySite`(PK `site`) | — | Spring | Spring · AI |
| `autobridge_telemetry` | PK `deviceId` · SK `tsMs`(N) | 24시간 (`ttl`) | IoT 규칙(게이트웨이 메시지 그대로) | Spring · AI |
| `autobridge_diagnoses` | PK `deviceId` · SK `createdAt` | 7일 | AI (운영 Agent · 경보 Lambda · 코드 진단) | Spring |
| `autobridge_control_requests` | PK `requestId` · GSI `byDevice`(PK `deviceId`, SK `createdAt`) | — | AI: 만들기(`pending`) / Spring: `status` · `decidedBy` · `readback` · `updatedAt` · `version` | Spring · AI |
| `autobridge_audit` | PK `requestId` · SK `sk`(`{ts}#{seq}`) | — | AI(`proposed` · `blocked`) · Spring(그 밖) — 추가만, 고치지 않음 | Spring |
| `autobridge_blocked` | PK `site` · SK `requestedAt` | 7일 | AI | Spring |
| `autobridge_notifications` | PK `site` · SK `sk`(`{ts}#{notificationId}`) | 7일 | Spring(`control_approved` · `control_rejected`) · AI(`alarm` · `approval`) — 추가만 | Spring |
| `autobridge_registry` | PK `profileId` · SK `version`(N) | — | AI (I4 확정) | Spring · AI |
| `autobridge_tests` | PK `scope`(`all` 또는 jobId) · SK `metric` | — | AI (측정 스크립트 · 파이프라인 finish) | Spring |
| `autobridge_regression` | PK `site` · SK `ts` | 30일 | AI (정기 시험) | Spring |
| `autobridge_users` | PK `googleSub` · GSI `byUserId`(PK `userId`) | — | Spring | Spring |
| `autobridge_idempotency` | PK `pk` | 24시간 (`ttl`) | Spring | Spring |

## 3. 테이블별 칸

### `autobridge_jobs`

| 칸 | 쓰는 쪽 | 설명 |
|---|---|---|
| `jobId` · `site` · `type` · `createdAt` | Spring (만들 때) | `jobId`는 `job_` + ULID. `site`는 늘 설정값 `AUTOBRIDGE_SITE` — A7 목록이 이 값으로 GSI를 읽는다 |
| `type` | Spring | `integration`(A4) · `fault_test`(C5) · `chat`(E1) · `diagnosis`(E6) |
| `status` · `step` · `progress` | Spring(만들 때 `queued`) · AI | 상태 전이는 5절 |
| `device` · `doc` · `request` · `wanted` · `targetBms` · `connection` · `answers` · `mode` · `source` | Spring (A4) | 요청 값 그대로(검사를 통과한 계약 칸만). `device.site`는 B3 승인 때 `autobridge_devices.site`가 된다. `doc.docType`은 원본 확장자로 정한 값(pdf → `text_pdf`, xlsx → `excel`, csv → `bacnet_list`) |
| `deviceId` · `fault` | Spring (C5 · E6) | 고장 시험 · 진단 대상 |
| `draftKey` | Spring (C5) · AI | 프로파일 초안 키 `jobs/{jobId}/profile.draft.json` |
| `contextJobId` | Spring (E1) | 대화가 가리키는 작업 |
| `executionId` | Spring | Step Functions 실행 ARN (`status = queued`일 때만 씀) |
| `error` | Spring · AI | Spring: 파이프라인 시작 실패 시 Problem(`code` · `title` · `detail` …). AI: 단계 실패 `{code, message}` |
| `reviewLeft` | Spring | B2 뒤 job_points를 다시 센 값, B3에서 0 |
| `device.deviceId` | Spring (B3) | null일 때만 한 번 `dev_` + ULID로 정한다 |
| `siteChecks` | Spring (B3) | `[{id, label, checked}]` |
| `updatedAt` | Spring · AI | 바꿀 때마다 |
| `elapsedS` · `tokens` · `costUsd` · `repair` · `conflicts` · `result` · `fromCache` | AI | 파이프라인 진행 칸 |

### `autobridge_job_points`

| 칸 | 쓰는 쪽 | 설명 |
|---|---|---|
| Point 모델 칸(`pointId` · `labelKo` · `kind` · `unit` · `source` · `transform` · `bacnet` · `confidence` · `evidence`) | AI | 공개 계약 `Job.points[]` 모양 |
| `aiRead` · `codeRead` · `textractRead` · `pageImageKey` · `sheet` | AI | B1 근거 화면용. `sheet`는 Excel 문서의 근거 시트 이름 |
| `reviewStatus` | AI(`pending`으로 만듦) · Spring | Spring은 `pending` → `ok` · `edited`만 |
| `reviewNote` · `editedChanges` | Spring (B2) | 검토 메모 · 고친 값 |

### `autobridge_devices`

| 칸 | 설명 |
|---|---|
| `deviceId` · `name` · `site` · `floor` · `vendor` · `model` · `transport` · `profileId` · `profileVersion` · `fromCache` | B3 · F4가 만든다. `site`는 B3이면 작업의 `device.site`(A4 요청), F4면 요청 `site`다. GSI `bySite`의 파티션 키라 빈 값이면 안 된다(A4 · F4가 400으로 막음). 설정 사이트와 다른 값이면 C1 · E3의 기본 목록(설정 사이트)에 나오지 않는다. `status` · `lastSeen` · `latest`는 저장하지 않고 C1이 telemetry로 계산 |
| `location` | `{floor, x, y}` (x · y는 평면도 0~1 비율) — C6 |
| `alarmAck` | `{by, at, note}` — E7, 다시 확인하면 덮어씀 |

### 그 밖의 테이블

| 테이블 | 칸 |
|---|---|
| `autobridge_job_logs` | `ts` · `step` · `level` · `message` · `ttl` |
| `autobridge_traces` | Span 칸(`seq` · `tool` · `kind` · `startMs` · `durMs` · `tokens` · `summary` · `result`) + `attempt` · `failure` · `evidence` · `patch` · `retest` · `ttl` |
| `autobridge_telemetry` | Telemetry 메시지 칸(`deviceId` · `ts` · `tsMs` · `volt` · `curr` · `powerKw` · `energyKwh` · `pf` · `freqHz` · `alarms` · `status` · `profileVersion`) + `ttl` |
| `autobridge_diagnoses` | Diagnosis 칸(`finding` · `alarms` · `evidence` · `suggestedRequestId` · `causes` · `recommendations`) + `chartKey` · `ttl`. 예전 항목에는 `causes` · `recommendations`가 없을 수 있다 |
| `autobridge_control_requests` | ControlRequest 칸(`command` · `reason` · `evidence` · `impact` · `risk` · `status` · `proposedBy` · `decidedBy` · `readback` · `createdAt` · `updatedAt`) + `version`. `audit` · `expiresAt` · `deviceName` · `floor`는 E3이 읽을 때 붙인다 |
| `autobridge_audit` | `requestId` · `sk` · `ts` · `actor` · `action` · `detail`. `detail`은 글이다 — E4는 `note`, 게이트웨이 결과(`readback_ok` · `readback_mismatch` · `failed`)는 다시 읽은 값의 JSON 글(예: `{"maxDemandW":0}`) |
| `autobridge_blocked` | `command` · `reason` · `requestedAt` · `ttl` |
| `autobridge_notifications` | `notificationId` · `ts` · `type` · `deviceId` · `jobId` · `title` · `body` · `linkScreen` · `ttl` |
| `autobridge_registry` | ProfileVersion 칸(`version` · `createdAt` · `createdBy` · `reason`(`approved` · `human_edit`) · `pointsCount`) + `vendor` · `model` · `docVersion` · `s3Key` · `docHash`. F2 `memory`는 이 항목의 `memory` 칸을 읽는데(없으면 빈 목록) 지금 쓰는 쪽은 없다 |
| `autobridge_tests` | TestSummary를 칸별로 나눠 저장 — 항목 하나 = `{scope, metric, <metric 이름>: 값}`. 시험 보고서는 metric `report#{jobId}` · 속성 `report`로 scope `all`과 그 jobId 두 곳에 |
| `autobridge_regression` | RegressionRun(`ts` · `passRate` · `failed`) 또는 EvalScore(`ts` · `score`) + `ttl` |
| `autobridge_users` | `googleSub` · `userId`(`usr_` + ULID) · `email` · `name` · `pictureUrl` · `role` · `createdAt` · `lastLoginAt` · `sessionVersion`(로그아웃 때 +1) |
| `autobridge_idempotency` | `pk`(`{userId}#{키}#{메서드}#{경로}`) · `requestHash` · `state`(`in_progress` · `completed`) · `statusCode` · `location` · `responseBody` · `createdAt` · `ttl` |

## 4. 시각 · 키 형식

| 칸 | 형식 | 쓰는 쪽 |
|---|---|---|
| ID | 접두사 + ULID 26자 (`job_` · `doc_` · `dev_` · `usr_` · `ntf_` · 제어 요청 `cr_`) | 만드는 쪽 |
| `autobridge_audit.sk` · 제어 요청 `updatedAt` · 알림 `ts` | `yyyy-MM-dd'T'HH:mm:ss.SSSSSS'Z'` (UTC 마이크로초) | Spring · AI 같은 형식 |
| `autobridge_regression.ts` | `yyyy-MM-dd'T'HH:mm:ss.SSS'Z'` (UTC 밀리초) | AI. D2가 같은 형식으로 기간 하한을 만들어 문자열 비교 |
| `autobridge_telemetry.tsMs` | epoch 밀리초 (숫자) | 게이트웨이 |
| `ttl` | epoch 초 | 쓰는 쪽 |

## 5. 작업 상태 전이 (`autobridge_jobs.status`)

이 표 밖의 전이는 금지다. 모든 상태 변경은 이전 상태를 조건으로 쓴다.

```text
queued ──▶ running ──▶ review ──▶ approved
  │          │  ▲  └──▶ done
  │          │  │  └──▶ failed
  │          ▼  │
  │        repairing ──▶ needs_human
  └──▶ failed
```

| 상태 | 바꾸는 쪽 | 언제 | 다음 상태 |
|---|---|---|---|
| `queued` | Spring | 작업을 만들 때(A4 · C5 · E1 · E6) | `running` · `failed` |
| `running` | AI | 첫 단계 시작 · 수리 뒤 재시험 | `repairing` · `review` · `done` · `failed` |
| `repairing` | AI | 가상 시험 실패, 수리 Agent 실행 중 | `running` · `needs_human` |
| `review` | AI | integration 작업이 시험 통과 | `approved` |
| `approved` | Spring | B3 승인 완료 (조건 `status = review`) | — (끝) |
| `done` | AI | fault_test 통과 · chat · diagnosis 완료 | — (끝) |
| `needs_human` | AI | 수리 3번 실패 | — (끝. 매뉴얼 · 요청을 고쳐 A4로 새 작업) |
| `failed` | Spring · AI | Spring: 파이프라인 · ai-api 시작 실패 (조건 `status = queued`). AI: 단계 오류 · 시간 초과 | — (끝) |

## 6. 제어 요청 상태 전이 (`autobridge_control_requests.status`)

이 표 밖의 전이는 금지다. Spring이 상태를 바꿀 때마다 `version`을 +1 한다(없으면 1로 보고 2부터).

| 상태 | 바꾸는 쪽 | 언제 | 조건 | 다음 상태 | 감사 기록 `action` |
|---|---|---|---|---|---|
| `pending` | AI | 운영 Agent가 제안 | `attribute_not_exists` | `approved` · `rejected` | `proposed` |
| `approved` | Spring (E4) | 허용 목록 재검사 통과 | `status = pending` | `executing` | `approved` |
| `rejected` | Spring (E4) | 사람이 거절 | `status = pending` | — (끝) | `rejected` |
| `executing` | Spring (E4) | command Shadow desired를 쓴 직후 | `status = approved AND updatedAt = 잡은 값` | `done` · `failed` | `executing` |
| `done` | Spring (E3) | reported `result=written` · 다시 읽은 값 일치 | `status = executing` | — (끝) | `written` · `readback_ok` |
| `failed` | Spring (E3) | 값 불일치 · `result=failed` · 30초 무응답 | `status = executing` | — (끝) | `written` · `readback_mismatch` / `failed` |
| (그대로) | Spring (E4) | `pending`에 `execute` | 상태를 바꾸지 않음, 403 | — | `denied_without_approval` |

- Shadow 쓰기가 실패해 `approved`에 멈춘 요청은 `updatedAt`이 30초 지난 뒤 다시 승인하면 `status = approved AND updatedAt = 읽은 값` 조건으로 실행권을 잡고 Shadow 쓰기부터 이어 간다.
- 감사 기록 `actor`: E4는 세션 사용자 ID, Shadow 결과는 `gateway`, 30초 무응답은 `backend`.
- 자세한 흐름: [features/agent-control.md](features/agent-control.md)

## 7. 그 밖의 전이

| 대상 | 전이 | 쓰는 쪽 |
|---|---|---|
| `autobridge_job_points.reviewStatus` | `pending` → `ok` · `edited` (조건 `reviewStatus = pending AND confidence = review`) | Spring (B2) |
| `autobridge_idempotency.state` | (없음) → `in_progress` → `completed`, 5xx면 항목 삭제 | Spring ([conventions.md](conventions.md#멱등-키)) |
| `autobridge_users.sessionVersion` | 로그아웃(G2)마다 +1 | Spring ([auth.md](auth.md)) |
