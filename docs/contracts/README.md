# 계약 (v1.8.1)

frontend · backend · ai · infra가 함께 지키는 API · 메시지 · 테이블 명세다. 이 폴더의 JSON 파일이 단일 원본이고, 코드 생성 · 계약 시험 · CI가 이 파일을 그대로 읽는다. 계약에 없는 칸 · 경로는 만들지 않는다.

## 파일

| 파일 | 내용 | 읽는 곳 |
|---|---|---|
| [openapi.public.json](openapi.public.json) | 공개 API (`/api/v1/…`, OpenAPI 3.0) — 33개 | frontend 타입 생성(`pnpm gen:api`) · backend 계약 시험 |
| [openapi.internal.json](openapi.internal.json) | 내부 API (ai-api `/v1/…`) — 8개 | ai 모델 생성(`poe gen-models`) · backend · ai 계약 시험 |
| [messages.schema.json](messages.schema.json) | 메시지 · 프로파일 JSON Schema — `$defs` 8개(메시지 7 + ProfileDoc) | ai 모델 생성 · 게이트웨이 · backend 계약 시험 |
| [dynamodb-tables.json](dynamodb-tables.json) | DynamoDB 테이블 16개 (키 · 인덱스 · TTL) | infra CDK(`infra/lib/stacks/data.ts`) · 로컬 시드 · 계약 시험 |
| [examples.json](examples.json) | operation ID · 메시지 이름별 예시 | 모든 계약 시험 · frontend 목(MSW) |

- 공개 OpenAPI는 `servers: /api`와 `/v1/...` 경로를 합쳐 외부 주소 `/api/v1/...`가 된다(backend `server.servlet.context-path=/api`).
- 판 번호는 한 값이다. 두 OpenAPI의 `info.version`, `dynamodb-tables.json`의 `version`, `messages.schema.json`의 `$comment`, `examples.json` I8의 `contract`가 모두 같고(`validate_contracts.py`가 검사), 태그 `contract-v<버전>`과도 같다(`contract-release` 워크플로가 검사). ai `CONTRACT_VERSION`(`/health`의 `contract`)도 같은 값이다(ai 계약 시험이 검사).

## 공통 규칙

- 경로 `/api/v1/…`(내부 ai-api는 `/v1/…`), JSON 키 camelCase, 열거값 소문자 snake_case(오류 `code`만 대문자)
- 값이 정해진 칸은 `enum`으로 적는다. 값 목록이 곧 계약이라, 생성 타입(`schema.d.ts` · ai 모델)이 그 값의 합집합이 되고 oasdiff가 값 목록이 바뀐 것을 잡는다. 응답 칸에 값을 더하면 그 칸으로 분기하는 화면 · 코드를 같은 PR에서 함께 고친다.
- 모든 칸은 항상 보낸다(값이 없으면 `null`). 시간은 ISO 8601 UTC, 그래프 점만 `[epochMs, 값]`
- 실패는 RFC 9457 Problem Details(`application/problem+json`) + `code` · `requestId`
- 헤더: `X-Request-Id`(전달), `Idempotency-Key`(A4 · B3 · C5 · E1 · E4 · E6 · E7 · F4), 내부 API는 `X-Internal-Token`
- 30초 넘게 걸리는 일은 `202` + `Location` + `{jobId, status: "queued"}`를 돌려주고, `GET /api/v1/jobs/{jobId}`로 진행을 본다.
- A5 `Job.result`의 모양은 작업 `type`이 정한다: `integration` · `fault_test`는 가상 미터 시험 결과(`summary` · `passed` · `total` · `failed`), `chat` · `diagnosis`는 Agent 답(`answer` · `evidence` · `agent` · `createdRequestId`). 결과 안에는 종류 칸이 없어 `discriminator`를 걸지 않는다. 결과가 아직 없을 때의 `null`을 OpenAPI 3.0 `oneOf`로는 한 갈래에만 맞게 적을 수 없어 `anyOf`로 적는다.

오류 코드 표 · 요청 수 제한 · 멱등 키 · 조회 주기는 [backend 문서](../backend/README.md)의 공통 규칙에 있다.

## 공개 API

제공: backend. 사용: frontend(화면), 로컬 스크립트(`scripts/local_*.py`). 엔드포인트별 요청 · 응답 · 오류 · 예시는 [backend 공개 API 레퍼런스](../backend/api.md)에 있다.

| ID | 메서드 | 경로 | 역할 |
|---|---|---|---|
| A1 | POST | `/api/v1/uploads` | 매뉴얼 · 음성을 올릴 주소 받기 |
| A2 | POST | `/api/v1/requests/interpret` | 요청 이해 + 문서 종류 판별 |
| A3 | POST | `/api/v1/voice` | 음성을 글자로 |
| A4 | POST | `/api/v1/jobs` | 연동 작업 시작 |
| A5 | GET | `/api/v1/jobs/{jobId}` | 작업 진행 · 결과 |
| A6 | GET | `/api/v1/jobs/{jobId}/trace` | Agent 수리 기록 |
| A7 | GET | `/api/v1/jobs` | 작업 목록 |
| B1 | GET | `/api/v1/jobs/{jobId}/points/{pointId}/evidence` | 근거 원문 |
| B2 | POST | `/api/v1/jobs/{jobId}/review` | 확인 · 수정 |
| B3 | POST | `/api/v1/jobs/{jobId}/approve` | 승인 → 현장 연결 (관리자) |
| B4 | GET | `/api/v1/jobs/{jobId}/artifacts` | 산출물 4종 (backend가 쓰는 CSV 2 · PDF 1 + ai가 쓰는 `profile.json`) |
| C1 | GET | `/api/v1/devices` | 설비 목록 |
| C2 | GET | `/api/v1/devices/{deviceId}/points` | 최신 값 |
| C3 | GET | `/api/v1/devices/{deviceId}/history` | 그래프 기록 |
| C4 | PUT | `/api/v1/twin/{deviceId}` | 가상 미터 조작 |
| C5 | POST | `/api/v1/devices/{deviceId}/faults` | 고장 넣고 시험 |
| C6 | PUT | `/api/v1/devices/{deviceId}/location` | 평면도 위치 저장 |
| C7 | GET | `/api/v1/twin/{deviceId}` | 가상 미터 상태 |
| D1 | GET | `/api/v1/tests/summary` | 시험 측정 숫자 |
| D2 | GET | `/api/v1/tests/regression` | 정기 시험 · Agent 평가 |
| E1 | POST | `/api/v1/chat` | Agent에게 질문 · 요청 |
| E2 | GET | `/api/v1/devices/{deviceId}/diagnosis` | 최근 진단 리포트 |
| E3 | GET | `/api/v1/control-requests` | 제어 제안 · 결과 · 감사 기록 |
| E4 | POST | `/api/v1/control-requests/{requestId}/decision` | 승인 · 거절 (관리자) |
| E5 | GET | `/api/v1/notifications` | 알림 |
| E6 | POST | `/api/v1/devices/{deviceId}/diagnosis` | 새 진단 시작 |
| E7 | POST | `/api/v1/devices/{deviceId}/alarm-ack` | 경보 확인 |
| F1 | GET | `/api/v1/registry` | 등록부 |
| F2 | GET | `/api/v1/registry/{profileId}` | 프로파일 상세 |
| F3 | POST | `/api/v1/devices/identify` | 장치 자동 인식 |
| F4 | POST | `/api/v1/devices` | 등록부 프로파일로 연결 (관리자) |
| G1 | GET | `/api/v1/me` | 내 정보 |
| G2 | POST | `/api/v1/auth/logout` | 로그아웃 |

## 내부 API

제공: ai(ai-api). 사용: backend(작업 역할 · 내부 토큰). 자세한 내용은 [ai 내부 API 레퍼런스](../ai/api.md)에 있다.

| ID | 메서드 | 경로 | 역할 | 부르는 공개 API |
|---|---|---|---|---|
| I1 | POST | `/v1/interpret` | 요청 이해 · 문서 종류 판별 | A2 |
| I2 | POST | `/v1/transcribe` | 음성 받아쓰기 | A3 |
| I3 | POST | `/v1/chat` | 대화 · 진단 작업 시작 | E1 · E6 |
| I4 | POST | `/v1/profiles/finalize` | 검토 반영 · 규칙 검사 · 등록부 확정 | B3 |
| I5 | POST | `/v1/devices/identify` | 게이트웨이로 장치 식별 + 등록부 후보 | F3 |
| I6 | POST | `/v1/devices/quick-test` | 확정 프로파일 빠른 시험 | F4 |
| I7 | POST | `/v1/local/pipeline` | 로컬 파이프라인 실행 (Step Functions 대신, 로컬만) | A4 · C5 |
| I8 | GET | `/health` | 상태 · 계약 판 | — (컨테이너 상태 검사 · `scripts/dev.sh`) |

## 메시지

`messages.schema.json`의 `$defs` 8개(메시지 7 + ProfileDoc)다. 형식과 예시는 [ai 메시지 문서](../ai/messages.md)와 [파이프라인 문서](../ai/pipeline.md)에 있다.

| 이름 | 쓰는 쪽 → 읽는 쪽 | 어디로 |
|---|---|---|
| Telemetry | 게이트웨이 → IoT 규칙 · 경보 Lambda | 주제 `autobridge/{site}/{deviceId}/telemetry` → `autobridge_telemetry` |
| ShadowConfigDesired | backend(B3 · F4) → 게이트웨이 | Shadow `config` desired — 새 프로파일 적용 |
| ShadowTwinDesired | backend(C4) → 가상 미터 | Shadow `twin` desired — 전압 · 경보 비트 · 통신 고장 |
| CommandDesired | backend(E4) → 게이트웨이 | Shadow `command` desired — 승인된 제어 명령 |
| CommandReported | 게이트웨이 → backend | Shadow `command` reported — 실행 결과 · 다시 읽은 값 |
| PipelineInput | backend → Step Functions `autobridge-pipeline` | 연동 · 고장 시험 · 정기 시험 입력 |
| StepOutput | 파이프라인 단계 Lambda → 다음 단계 | 단계 출력 (큰 데이터는 S3 키로) |
| ProfileDoc | ai(I4) → 게이트웨이 · backend | `profiles/{profileId}/v{n}/profile.json` — 게이트웨이가 읽는 유일한 설정 |

## 테이블

`dynamodb-tables.json`의 테이블이다(이름 앞 `autobridge_`). 칸 · 칸 소유 · 상태 전이는 [데이터 모델](../backend/data-model.md)에 있다.

| 테이블 | 파티션 키 | 정렬 키 | 인덱스 | TTL |
|---|---|---|---|---|
| `autobridge_jobs` | jobId | — | byRecent | — |
| `autobridge_job_logs` | jobId | seq | — | ttl |
| `autobridge_job_points` | jobId | pointId | — | — |
| `autobridge_traces` | jobId | sk | — | ttl |
| `autobridge_devices` | deviceId | — | bySite | — |
| `autobridge_telemetry` | deviceId | tsMs | — | ttl |
| `autobridge_diagnoses` | deviceId | createdAt | — | ttl |
| `autobridge_control_requests` | requestId | — | byDevice | — |
| `autobridge_audit` | requestId | sk | — | — |
| `autobridge_blocked` | site | requestedAt | — | ttl |
| `autobridge_notifications` | site | sk | — | ttl |
| `autobridge_registry` | profileId | version | — | — |
| `autobridge_tests` | scope | metric | — | — |
| `autobridge_regression` | site | ts | — | ttl |
| `autobridge_users` | googleSub | — | byUserId | — |
| `autobridge_idempotency` | pk | — | — | ttl |

S3 경로 · IoT 이름은 [infra 문서](../infra/README.md)에 있다.

## 검사

```bash
cd infra
uv run --no-project --with-requirements requirements-contract.txt python scripts/validate_contracts.py
npx redocly lint ../docs/contracts/openapi.public.json ../docs/contracts/openapi.internal.json
```

`validate_contracts.py`는 공개 API 33개 · 내부 API 8개 · 메시지 `$defs` 8개(메시지 7 + ProfileDoc) · 테이블 16개의 ID 집합, 판 번호가 모든 파일에서 같은지, 그리고 모든 예시가 스키마에 맞는지 확인한다. 각 부분의 계약 시험(`ai`: `pytest -m contract`, `backend`: `./gradlew contractTest`, `frontend`: `pnpm test:contract`)은 구현이 이 파일과 맞는지 본다.

## 바꾸는 법

1. `contract-change` 이슈 양식으로 바꿀 내용과 영향받는 부분을 적는다.
2. 이 폴더의 파일과, 그 계약을 쓰는 코드 · 생성물(ai `uv run poe gen-models`, frontend `pnpm gen:api`)을 같은 PR에서 고친다.
3. 판 번호를 아래 규칙대로 올리고(두 OpenAPI `info.version` · `dynamodb-tables.json` `version` · `messages.schema.json` `$comment` · `examples.json` I8 `contract` · ai `CONTRACT_VERSION`), 아래 판 이력에 한 줄을 더한다.
4. 합친 뒤 태그 `contract-v<버전>`을 develop에 있는 커밋에 달아 push하면 릴리스가 만들어진다. 깨지는 변경을 허용해 합쳤으면 태그를 바로 단다. 태그를 달기 전까지는 뒤이은 PR도 같은 변경을 깨지는 변경으로 다시 본다.

CI가 PR마다 하는 일:

- **oasdiff 비교** — 판 번호가 가장 큰 `contract-v*` 태그(태그가 없으면 PR base 커밋)와 두 OpenAPI를 비교한다. 깨지는 변경(oasdiff `ERR`)이 있으면 PR에 `contract-change` 라벨이 있어야 통과한다.
- **`규약:맞음` · `규약:틀림` 라벨** — PR에 `contract` 라벨이 있으면 그 PR에서 돈 ai · backend 계약 시험 결과로 붙인다. frontend `test:contract`는 이 판정에 들어가지 않는다(실패하면 `ci`가 실패한다). ai · backend가 바뀌지 않은 PR은 판정을 건너뛴다.

### 판 규칙

| 변경 | 판 |
|---|---|
| 설명 · 예시 · 오류 응답 명시처럼 모양이 바뀌지 않는 것, 이미 글자인 칸에 쓰는 값을 넓히는 것 | 패치 (`1.7.x`) |
| 선택 칸 · 새 API · null 허용 · 응답 열거값 추가처럼 넓히기 | 부 (`1.x.0`) |
| 서버가 이미 거절하던 값을 계약에 적는 것(요청 칸 `enum` · 글자 상한) | 부 (`1.x.0`) — oasdiff는 깨지는 변경으로 보므로 `contract-change` 라벨. PR에 "기존 클라이언트 영향 없음"의 근거(서버 검사 코드)를 적는다 |
| 칸 삭제 · 이름 · 형식 변경 · 필수 추가 · 쓰던 값 삭제 | 주 (`2.0.0`) — `contract-change` 라벨 |

## 판 이력

판마다 위 규칙의 어느 줄에 해당하는지 적는다. 1.7.2까지는 `info.version`이 `1.0.0`에 머물러 판이 문서에만 있었고, 1.7.3부터 `info.version`이 계약 판과 같다.

| 판 | 바뀐 것 |
|---|---|
| 1.8.1 | B2 `ReviewRequest.changes`(ReviewChanges)의 칸 정의 — `unit` · `scale` · `wordOrder` · `choice`(모두 선택 · null 허용, null이면 그대로). 화면이 보내고 ai `review_changes`가 읽던 모양을 적은 것이라 모양은 그대로다. 정의 밖 칸을 막지 않으므로(`additionalProperties` 없음) 기존 요청도 그대로 통과한다 — 패치 판 |
| 1.8.0 | 값이 정해진 칸에 `enum` — 작업 `type` · `status` · `step`/`stage` · `repair.state` · `doc.docType`, A2 `docType`, A4 · C5 · E1 · E6 202 `status`, A6 span `kind` · `result`, B2 `decision`, B4 `kind`, C1 `status` · `transport`, C2 `status`, C3 `point` · `range`, C5 `type`, E3 `status` · `risk` · `audit[].action`, E4 요청 `decision` · 응답 `status`, E5 `type`, A4 · F3 · F4 · I5 · I6 `connection.transport`, I1 `docType`, I7 `entry`, I8 `status`, 메시지 Telemetry `status` · CommandReported `result` · PipelineInput `entry` · ShadowConfigDesired · ProfileDoc `connection.transport`. A5 `result`를 type별 모양(`anyOf`)으로. 예시를 실제 값으로(A5 `repair.state` `repairing`, E4 `status` `executing`, I8 `contract`). 판 표시를 한 값으로(`dynamodb-tables.json` `version`, `messages.schema.json` `$comment`) — 부 판. 요청 칸 `enum`은 backend · ai가 이미 같은 값만 받던 것이라 기존 클라이언트 영향 없음(oasdiff `request-property-became-enum`). A5 `result` `anyOf`도 oasdiff가 깨지는 변경으로 보지만 실제 응답 모양은 그대로다 |
| 1.7.3 | A5 `Job.error`에 `code` · `message` · `title` · `detail`. G1 `Me.role` 값 `admin` · `member`. B3 · E4 · F4에 403 `FORBIDDEN`(관리자만) 명시, E2 진단 없음 404 명시. `info.version`을 계약 판과 같게. 요청 글자 상한(`ChatRequest.prompt` · `InterpretRequest.request` · `JobCreate.request` ≤ 2000자). 요청 상한 추가는 oasdiff 기준 깨지는 변경이다. backend 입력 길이 검사(2000자 넘으면 400)와 같은 때 넣었고 공개 전이라 패치 판으로 올렸다 — 지금 규칙이면 부 판 + `contract-change` 라벨이다 |
| 1.7.2 | 값 넓힘, 스키마 파일은 그대로(패치). ProfileDoc `source.type`에 `uint64` · `int64` · `float64`, `wordOrder` `CDAB`, `transform.expr`에 매뉴얼 배율. A2 `docType`에 `bacnet_list` · `unknown`. A5 `error.code`에 `UnreadableDocumentError`(레지스터 표가 없는 문서) |
| 1.7.1 | B1 `pageImageUrl` null 허용(Excel 문서 · 쪽 그림 없음), `sheet`(Excel 근거 시트 이름) 추가 |
| 1.7 | C4 요청 `comm`(`normal` · `no_response` · `no_data`), TwinState `desired.comm` · `reported.comm`, ShadowTwinDesired `comm`. E5 알림 종류 `control_approved` · `control_rejected` |
| 1.6.1 | A4 요청 `device.vendor` · `device.model`(선택, 100자까지) |
| 1.6 | 새 API C6 · C7 · E6 · E7. C1 `location` · `alarmAck`, C4 `alarmBits` · `rampMs` · `reset`, E2 `causes` · `recommendations`, E3 `expiresAt` · `deviceName` · `floor` · `version`, E4 `note`, B3 `siteChecks`, A2 `questions` · `candidatePoints`, A7 `createdAt` · `stage` · `tokens` · `costUsd`, D1 `reports`, F2 `?version=`. I3 `mode`(`chat` · `diagnosis`). ShadowTwinDesired `alarmBits` · `rampMs` |
| 1.5 | 내부 API에서 값이 없을 수 있는 20칸 null 허용 (I1 · I3 · I5 · I6) |
| 1.4 | 공개 API에서 값이 없을 수 있는 48칸 null 허용 |
| 1.3 | 메시지 `ShadowConfigDesired` · `ShadowTwinDesired` 추가, 제어 Shadow 메시지 이름 `CommandDesired` · `CommandReported`. 이름 변경은 깨지는 변경이다. 공개 전이라 부 판으로 올렸다 — 지금 규칙이면 주 판이다 |
| 1.2 | PipelineInput `dryRun`(단계가 Bedrock · Textract를 부르지 않고 설정 · 권한만 확인 — 스모크용) |
| 1.1 | ProfileDoc 포인트 `requires`(특정 모델에서만 읽는 포인트) |
| 1.0 | 첫 판 |
