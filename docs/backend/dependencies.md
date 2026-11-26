# backend가 다른 부분에 기대하는 것

backend가 부르거나 읽는 바깥 서비스 · 저장소와 필요한 권한이다. 이 계약이 바뀌면 backend도 같이 바뀌어야 한다.

| 대상 | 제공하는 쪽 | 문서 |
|---|---|---|
| ai-api 내부 API (I1~I7) | ai | [../ai/README.md](../ai/README.md) · [`../contracts/openapi.internal.json`](../contracts/openapi.internal.json) |
| 파이프라인 상태 머신 · Lambda · 운영 Agent | ai · infra | [../ai/README.md](../ai/README.md) · [../infra/README.md](../infra/README.md) |
| DynamoDB 테이블 · S3 버킷 · IoT · IAM · Secrets · SSM | infra | [../infra/README.md](../infra/README.md) · [data-model.md](data-model.md) |
| 메시지(Shadow · 파이프라인 입력) | 계약 | [`../contracts/messages.schema.json`](../contracts/messages.schema.json) |
| 화면 | frontend | [../frontend/README.md](../frontend/README.md) · [auth.md](auth.md#화면-연결) |
| 라이브러리 | Gradle | [아래](#라이브러리) |

## ai-api 내부 API

주소는 `AUTOBRIDGE_AI_API_URL`, 경로는 `/v1/...`(context path 없음). I1~I7은 모두 `POST` JSON이고 헤더 `X-Internal-Token`(= `AUTOBRIDGE_INTERNAL_TOKEN`) · `X-Request-Id`(공개 요청과 같은 값, `common/RequestContext`에서 읽음)를 붙인다. 클라이언트는 `ai/AiApiClient`(HTTP/1.1, 연결 2초), I4는 `ai/ProfileFinalizer`가 감싼다.

| ID | 경로 | 부르는 공개 API | 읽기 시간 한도 | backend가 기대하는 응답 |
|---|---|---|---|---|
| I1 | `POST /v1/interpret` | A2 (본문 그대로 전달) | 22초 | 200 `Interpretation` 그대로 화면에 |
| I2 | `POST /v1/transcribe` | A3 (본문 그대로 전달) | 22초 | 200 `VoiceResult` |
| I3 | `POST /v1/chat` | E1 (`mode` 없음 = chat) · E6 (`mode: "diagnosis"`) | 3초 | 202 — 작업은 AI가 `autobridge_jobs`에 진행 · 결과를 씀 |
| I4 | `POST /v1/profiles/finalize` | B3 · B4 | 22초 | 200 `{profileId, profileVersion, s3Key, …}`. **같은 jobId면 새 판을 만들지 않고 첫 결과를 돌려줘야 한다**(B3 재시도 · B4가 이 성질에 기댐) |
| I5 | `POST /v1/devices/identify` | F3 | 17초 | 200 `IdentifyResult`. 설비가 답하지 않으면 409 `DEVICE_OFFLINE` |
| I6 | `POST /v1/devices/quick-test` | F4 | 22초 | 200 `{passed, total, failed[]}` (passed · total은 int32 정수, failed는 배열) |
| I7 | `POST /v1/local/pipeline` | A4 · C5 (`AUTOBRIDGE_SFN_PIPELINE_ARN`이 빌 때만) | 3초 | 202 |

- I8 `GET /health`는 공개 API가 아니라 상태 확인 `downstream`의 `aiApi` 항목만 부른다(토큰 없이, `AUTOBRIDGE_HEALTH_TIMEOUT` 안에 2xx면 UP — [configuration.md](configuration.md#상태-확인)).
- 요청 본문 예시는 [`../contracts/examples.json`](../contracts/examples.json)의 `internal.I1` ~ `internal.I7`.
- 실패 처리는 [conventions.md — ai-api에서 넘어오는 오류](conventions.md#ai-api에서-넘어오는-오류)에 한 번만 적는다. 그래서 ai-api는 화면에 그대로 보여 줄 요청 · 상태 오류를 `VALIDATION_FAILED`(400) · `REVIEW_NOT_DONE`(409) · `CONFLICT`(409) · `NOT_FOUND`(404) · `DEVICE_OFFLINE`(409) Problem으로 줘야 한다. 그 밖의 오류는 화면에 502로 보인다.
- 비용이 드는 호출이라 자동 재시도하지 않는다.

### backend가 ai-api에 보내는 본문

| ID | 본문 |
|---|---|
| I1 | A2 요청 본문 그대로 `{docKey, request}` |
| I2 | A3 요청 본문 그대로 `{audioKey}` |
| I3 (E1) | `{jobId, prompt, contextJobId, deviceId, screen}` |
| I3 (E6) | `{jobId, prompt, contextJobId: null, deviceId, screen: "diagnosis", mode: "diagnosis"}` |
| I4 | `{jobId, approver}` — approver = 세션 userId |
| I5 | `{connection}` (8칸, 검사 뒤 그 칸만) |
| I6 | `{profileId, version, connection}` |
| I7 | `PipelineInput` `{jobId, entry, fault, deviceId}` |

## Step Functions

| 항목 | 내용 |
|---|---|
| 상태 머신 | `AUTOBRIDGE_SFN_PIPELINE_ARN` (infra가 만드는 `autobridge-pipeline`) |
| 호출 | `StartExecution`, 실행 이름 = jobId (이미 있으면 성공으로 봄) |
| 입력 | `PipelineInput` (`messages.schema.json`) |
| A4 | `{jobId, entry: "full", fault: null, deviceId: null}` |
| C5 | `{jobId, entry: "twin_test", fault: {type}, deviceId}` — 확정 프로파일 사본 `jobs/{jobId}/profile.draft.json`을 미리 만든다 |
| 실패 | 작업을 `failed`로 바꾸고 `error`에 502 `UPSTREAM_AI_FAILED` Problem을 남긴 뒤 502로 답한다. 로컬(I7)은 ai-api 오류 규칙을 따르고 3초를 넘으면 504 `UPSTREAM_TIMEOUT`이다(`job/JobLauncher` · `PipelineStarter`) |

파이프라인은 `autobridge_jobs`의 진행 칸 · 상태(`running` → `review` · `done` …)를 직접 쓴다. backend는 A5에서 그 값을 읽기만 한다.

## DynamoDB

테이블 · 키 · 칸 소유 · 상태 전이는 [data-model.md](data-model.md). backend가 쓰는 연산:

| 연산 | 대상 |
|---|---|
| `GetItem` · `PutItem` · `UpdateItem` · `DeleteItem` · `Query` | `autobridge_*` 테이블과 그 인덱스 |
| `TransactWriteItems`(UpdateItem 2건) | B2 — `job_points` 검토 칸 + `jobs.updatedAt` |
| `Scan` | `autobridge_registry` · `autobridge_devices` (F1) |

backend가 기대하는 인덱스: `autobridge_jobs.byRecent` · `autobridge_devices.bySite` · `autobridge_control_requests.byDevice` · `autobridge_users.byUserId`.

## S3

버킷은 `AUTOBRIDGE_BUCKET` 하나다.

| 키 | backend가 하는 일 | 쓰는 쪽 |
|---|---|---|
| `uploads/{docKey}/source.{pdf,xlsx,csv,webm}` | A1 미리 서명 PUT 주소 발급(10분), A2 · A3 · A4에서 있는지 확인 | 브라우저 |
| `pages/{docKey}/p{n}.png` | B1 미리 서명 GET 주소(10분), 있는지 확인 | AI |
| `jobs/{jobId}/profile.draft.json` | C5가 확정 프로파일을 복사(`CopyObject`) | backend · AI |
| `profiles/{profileId}/v{n}/profile.json` | 읽기 (B3 · C5 · E4 · F2) | AI (I4) |
| `profiles/{profileId}/v{n}/artifacts/{points.csv, bacnet_objects.csv, integration_spec.pdf}` | B3이 처음 한 번 씀, B4 서명 주소 | backend |
| `diagnoses/{deviceId}/{ts}.png` (진단 `chartKey`) | E2 미리 서명 GET 주소(10분) | AI |

- 객체가 있는지는 `ListObjectsV2`로 확인한다(`aws/S3Keys`). `ListBucket` 권한 없이 없는 키를 `GetObject` · `HeadObject`하면 404가 아니라 403이 오므로, 403을 "없음"으로 읽으면 진짜 권한 오류를 숨긴다.
- 미리 서명 주소는 AWS에서는 기본 S3 주소와 작업 역할 자격 증명으로 만든다. `AUTOBRIDGE_S3_PUBLIC_ENDPOINT`는 로컬 전용이다 — 값이 있으면 그 주소에 고정 자격 증명 `local`/`local` · path-style로 서명하므로 aws 프로필에서는 비어 있어야 시작한다(`config/AwsSettings`).
- 상태 확인 `s3Storage`는 `profiles/` 접두사로 `ListObjectsV2`(최대 1개)를 부른다.

## IoT Core

| 항목 | 이름 | backend가 하는 일 |
|---|---|---|
| Thing | `autobridge-{deviceId}` | B3 · F4에서 `CreateThing` (이미 있으면 성공). IoT 끝점이 있을 때만 |
| named Shadow `config` | Thing `autobridge-{deviceId}` | B3 · F4가 desired `ShadowConfigDesired` `{profileId, profileVersion, s3Key, connection}`를 씀 → 게이트웨이가 reported |
| named Shadow `twin` | 같음 | C4가 desired `ShadowTwinDesired` `{volt, alarms, alarmBits, rampMs, comm}`를 씀, C4 · C7이 reported를 읽음 → 가상 미터가 따름 |
| named Shadow `command` | 같음 | E4가 desired `CommandDesired` `{requestId, command}`를 씀, E3 · E4가 reported `CommandReported` `{requestId, result, readback, at}`를 읽음 → 게이트웨이가 씀 |

- 호출: `UpdateThingShadow` · `GetThingShadow` (`AUTOBRIDGE_IOT_ENDPOINT`). IoT Shadow는 desired를 합쳐 저장하고 null 칸을 지우므로, backend는 twin desired를 쓸 때 다섯 칸을 늘 함께 쓴다.
- 게이트웨이 · 가상 미터의 동작은 [../ai/README.md](../ai/README.md).
- IoT 끝점이 없으면 게이트웨이 HTTP `GET`/`POST {AUTOBRIDGE_EDGE_URL}/local/shadow?thingName=…&name=…`(헤더 `X-Internal-Token`, 본문 `{"state":{"desired":…}}`)로 같은 일을 한다. 둘 다 없으면 프로세스 메모리.

### 게이트웨이에 기대하는 것

| 항목 | 기대 |
|---|---|
| telemetry | `autobridge/{site}/{deviceId}/telemetry`로 1초마다 Telemetry 메시지 → IoT 규칙이 `autobridge_telemetry`에 저장. backend는 마지막 `tsMs`로 설비 상태를 계산한다(5초 delayed, 15초 offline) |
| 시계 | 게이트웨이가 쓴 `tsMs`를 서버 시계와 비교하므로 NTP 동기화가 필요하다 |
| command 결과 | 명령을 쓴 뒤 같은 `requestId`로 reported `result`(`written` · `failed`)와 다시 읽은 값 `readback.maxDemandW`(W)를 30초 안에 남긴다 |
| 차단 규칙 | backend의 허용 목록 · 차단 목록(기준 구현 `control/AllowList`)과 같은 규칙으로 한 번 더 막는다. 두 구현은 공용 판정 사례 [`../contracts/control-allowlist.cases.json`](../contracts/control-allowlist.cases.json)로 함께 시험한다(backend `AllowListTest`가 읽음, 게이트웨이 시험도 같은 파일을 써야 함) |
| 상태 확인 | `GET {AUTOBRIDGE_EDGE_URL}/health`가 2xx (backend 상태 확인 `edgeGateway` 항목) |

## Secrets Manager · SSM

backend는 실행 중에 Secrets Manager · SSM API를 부르지 않는다. ECS가 작업을 시작할 때 환경 변수로 넣는다([configuration.md](configuration.md#aws에서-값이-들어오는-곳)).

| 이름 | 종류 | 환경 변수 |
|---|---|---|
| `autobridge/google-oauth` | Secrets Manager (JSON 키 `GOOGLE_CLIENT_ID` · `GOOGLE_CLIENT_SECRET`) | 같은 이름 |
| `autobridge/session-key` | Secrets Manager | `AUTOBRIDGE_SESSION_KEY` |
| `autobridge/admin-emails` | Secrets Manager | `AUTOBRIDGE_ADMIN_EMAILS` |
| `autobridge/edge-secret` | Secrets Manager | `AUTOBRIDGE_EDGE_SECRET` |
| `autobridge/internal-token` | Secrets Manager | `AUTOBRIDGE_INTERNAL_TOKEN` |
| `/autobridge/meter-devices` | SSM | `AUTOBRIDGE_METER_DEVICES` |
| `/autobridge/allowed-emails` | SSM | `AUTOBRIDGE_ALLOWED_EMAILS` |
| `/autobridge/allowed-domains` | SSM | `AUTOBRIDGE_ALLOWED_DOMAINS` |

## IAM 작업 역할 권한

backend ECS 작업 역할에 필요한 권한이다(정의: `infra/lib/stacks/backend.ts`).

| 권한 | 리소스 |
|---|---|
| `dynamodb:GetItem` · `PutItem` · `UpdateItem` · `DeleteItem` · `Query` | `table/autobridge_*`, `table/autobridge_*/index/*` |
| `dynamodb:Scan` | `table/autobridge_registry` · `table/autobridge_devices` |
| `s3:GetObject` · `s3:PutObject` | `autobridge-aws-{account}/*` |
| `s3:ListBucket` | 버킷, 조건 `s3:prefix` = `uploads/*` · `pages/*` · `profiles/*` · `jobs/*` |
| `states:StartExecution` | `stateMachine:autobridge-pipeline` |
| `iot:CreateThing` · `iot:UpdateThingShadow` · `iot:GetThingShadow` | `thing/autobridge-*` |

- Secrets · SSM 읽기는 작업 역할이 아니라 ECS 실행 역할이 한다.
- `ListBucket` 접두사에 `diagnoses/`가 없으므로 E2 차트는 존재 확인 없이 서명 주소만 만든다.

## 라이브러리

판은 `backend/gradle/libs.versions.toml` 한 곳에서 정한다. Spring Boot BOM이 관리하는 라이브러리는 판을 따로 적지 않는다.

| 범위 | 라이브러리 | 판 | 쓰는 곳 |
|---|---|---|---|
| 실행 | Spring Boot (`starter-webmvc` · `validation` · `actuator` · `security` · `oauth2-client`) | 4.1.2 | HTTP · `@Valid` · 상태 확인 · 보안 · Google 로그인 |
| 실행 | Jackson 3 (`tools.jackson`, webmvc가 끌어옴) | Boot 관리 | HTTP 본문 · 저장소 JSON · 멱등 해시. Jackson 2(`com.fasterxml.jackson.databind`)는 쓰지 않는다. 어노테이션만 Jackson 3도 쓰는 `com.fasterxml.jackson.annotation` 패키지다 |
| 실행 | AWS SDK for Java v2 BOM (`dynamodb` · `s3` · `sfn` · `iot` · `iotdataplane` · `apache-client`) | 2.41.13 | DynamoDB · S3 · Step Functions · IoT |
| 실행 | openhtmltopdf (`openhtmltopdf-pdfbox`) | 1.1.114 | `integration_spec.pdf` |
| 시험 | `spring-boot-starter-test` | Boot 관리 | JUnit 5 · Mockito · AssertJ · Spring 시험 도구 |
| 시험 | networknt `json-schema-validator` | 1.5.9 | 계약 시험 (`docs/contracts/`, 계약 판 1.8.1) |
| 시험 | Testcontainers | 2.0.2 | `integrationTest` (DynamoDB Local) |
| 시험 | ArchUnit (`archunit-junit5`) | 1.4.1 | `ArchitectureTest` (패키지 구조 규칙) |
