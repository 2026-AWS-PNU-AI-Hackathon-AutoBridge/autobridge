# backend — 공개 API 서버

AutoBridge 화면이 부르는 공개 API(`/api/v1/…`)를 제공하는 Spring Boot 서버다. 코드는 레포의 `backend/`에 있다.

| 영역 | 하는 일 | API |
|---|---|---|
| 연동 작업 | 매뉴얼 업로드 주소, 요청 이해, 연동 작업 시작 · 진행 조회 | A1~A7 |
| 검토 · 승인 | 근거 보기 · 포인트 검토, 관리자 승인 → 프로파일 확정 · 산출물 · 현장 연결 | B1~B4 |
| 설비 | 설비 목록 · 최신 값 · 그래프, 가상 미터 조작, 고장 시험, 평면도 위치 | C1~C7 |
| 시험 결과 | 시험 측정 숫자 · 정기 시험 | D1 · D2 |
| Agent · 제어 | 대화 · 진단, 제어 제안 승인 → IoT Shadow로 설비 쓰기, 알림, 경보 확인 | E1~E7 |
| 등록부 | 승인된 프로파일 목록, 장치 인식, 기존 프로파일로 새 설비 연결 | F1~F4 |
| 로그인 | Google 로그인 · 세션 · 역할 | G1 · G2 |

문서 읽기 · 표준화 · 시험 · 수리 · Agent 같은 AI 일은 직접 하지 않고 ai-api 내부 API와 Step Functions 파이프라인을 부른다.

## 문서

| 문서 | 담는 것 |
|---|---|
| [api.md](api.md) | **공개 API 레퍼런스** — operation(A1~G2)마다 메서드 · 경로 · 요청 · 응답 · 오류 · 권한 · 예시 |
| [conventions.md](conventions.md) | 공통 규칙 — 헤더 · 요청 검사 · 오류 형식과 코드 표 · ai-api 오류 전달 · 요청 수 제한 · 멱등 키 · 202 작업 · 조회 주기 · 바깥 호출 시간 한도 |
| [auth.md](auth.md) | 로그인 · 세션 쿠키 · CSRF · 역할 · 화면 연결 · 개발용 로그인 (G1 · G2) |
| [artifacts.md](artifacts.md) | 산출물 파일 형식 — `points.csv` · `bacnet_objects.csv` · `integration_spec.pdf` · `profile.json` |
| [configuration.md](configuration.md) | 프로필 · 환경 변수 표 · AWS에서 값이 들어오는 곳 |
| [dependencies.md](dependencies.md) | backend가 기대하는 것 — ai-api 내부 API · Step Functions · DynamoDB · S3 · IoT Shadow · Secrets/SSM · IAM · 라이브러리 |
| [data-model.md](data-model.md) | DynamoDB 테이블 · 키 · 인덱스 · 칸 소유 · 상태 전이 (backend · ai 공통) |
| [features/jobs.md](features/jobs.md) | A1~A7 업로드 · 요청 이해 · 작업 시작 · 진행 조회 |
| [features/review-approval.md](features/review-approval.md) | B1~B4 검토 · 승인 · 산출물 · 설비 등록 |
| [features/devices.md](features/devices.md) | C1~C7 · E7 설비 · 값 · 기록 · 가상 미터 · 고장 · 위치 · 경보 확인 |
| [features/tests.md](features/tests.md) | D1 · D2 시험 측정 · 정기 시험 |
| [features/agent-control.md](features/agent-control.md) | E1~E6 대화 · 진단 · 제어 요청 · 알림 |
| [features/registry.md](features/registry.md) | F1~F4 등록부 · 장치 인식 · 등록부로 연결 |

계약 원본은 [`../contracts/`](../contracts/README.md)다(판 1.8.1) — 공개 API [`openapi.public.json`](../contracts/openapi.public.json), 내부 API [`openapi.internal.json`](../contracts/openapi.internal.json), 메시지 [`messages.schema.json`](../contracts/messages.schema.json), 테이블 [`dynamodb-tables.json`](../contracts/dynamodb-tables.json), 예시 [`examples.json`](../contracts/examples.json), 제어 허용 목록 판정 사례 [`control-allowlist.cases.json`](../contracts/control-allowlist.cases.json).

## 남에게 제공하는 것 · 기대하는 것

| 방향 | 내용 | 문서 |
|---|---|---|
| 제공 | 공개 API 33개 (`/api/v1/…`), 세션 쿠키 인증 | [api.md](api.md) · [auth.md](auth.md) |
| 제공 | 산출물 4종 중 backend가 쓰는 CSV 2 · PDF 1을 S3에 씀 (나머지 `profile.json`은 ai가 씀) | [artifacts.md](artifacts.md) |
| 제공 | IoT named Shadow desired — `config`(프로파일 적용) · `twin`(가상 미터) · `command`(승인된 제어) | [dependencies.md](dependencies.md#iot-core) |
| 제공 | 제어 허용 목록의 기준 구현(`control/AllowList`)과 공용 판정 사례 | [features/agent-control.md](features/agent-control.md#허용-목록--차단-목록) |
| 기대 | ai-api I1~I7 · `GET /health` | [dependencies.md](dependencies.md#ai-api-내부-api) · [../ai/README.md](../ai/README.md) |
| 기대 | 파이프라인 상태 머신이 `autobridge_jobs` 진행 칸을 씀 | [dependencies.md](dependencies.md#step-functions) |
| 기대 | 테이블 · 버킷 · IoT · Secrets · SSM · IAM 역할 | [dependencies.md](dependencies.md) · [../infra/README.md](../infra/README.md) |
| 사용자 | 화면 | [../frontend/README.md](../frontend/README.md) · [auth.md](auth.md#화면-연결) |

## 구성

- Java 21 · Spring Boot 4.1 · Gradle(Kotlin DSL) · Jackson 3(`tools.jackson`, Boot가 관리) · AWS SDK for Java v2(동기 Apache HTTP 클라이언트) · openhtmltopdf(PDF) · Spring Security OAuth2 Client. 판은 [dependencies.md](dependencies.md#라이브러리)
- Gradle 프로젝트 이름 `autobridge-backend`, 실행 파일 `build/libs/app.jar`

## 코드 구조

코드는 `backend/src/main/java/io/autobridge/api/` 아래에 있고, 패키지는 기능(API 묶음)별로 나눈다.

| 패키지 | 맡은 API | 주요 클래스 |
|---|---|---|
| `upload` | A1 (A2 · A3 · A4의 원본 확인도) | `UploadController` · `UploadService` |
| `interpret` | A2 · A3 | `InterpretController` (ai-api I1 · I2 결과를 그대로 전달) |
| `job` | A4~A7 | `JobController` · `JobService` · `JobRepository` · `JobTypes` · `JobViews` · `JobLauncher`(A4 · C5 · E1 · E6 작업 저장 · 시작 공용) · `PipelineStarter`(A4 · C5) |
| `review` | B1 · B2 | `ReviewController` · `ReviewService` |
| `approval` | B3 | `ApprovalController` · `ApprovalService` |
| `artifact` | B4 | `ArtifactController` · `ArtifactService` · `ArtifactStore`(B3에서 파일 쓰기 · B4 서명), `export/`(`PointsCsvWriter` · `BacnetCsvWriter` · `SpecPdfWriter` · `Csv`) |
| `device` | C1 · C2 · C3 · C6 · E7, C4 · C7 | `DeviceController` · `DeviceService` · `DeviceRepository` · `DeviceStatus` · `TwinController` · `TwinService` · `DeviceProvisioner`(B3 · F4 설비 연결) · `ConnectionSettings`(A4 · F3 · F4 접속 칸) |
| `testrun` | D1 · D2, C5 | `TestRunController` · `TestRunService` · `TestsRepository` · `FaultTestController` · `FaultTestService` |
| `chat` | E1 | `ChatController` · `ChatService` |
| `diagnosis` | E2 · E6 | `DiagnosisController` · `DiagnosisService` · `DiagnosisRepository` |
| `control` | E3 · E4 | `ControlController` · `ControlService` · `ControlRepository` · `AllowList` · `ShadowCommandReconciler` · `ControlNotifier` |
| `notification` | E5 | `NotificationController` · `NotificationRepository` |
| `registry` | F1~F4 | `RegistryController` · `RegistryService` · `RegistryRepository` |
| `auth` | G1 · G2 | `SecurityConfig` · `SessionFilter` · `CsrfCookieFilter` · `AccessPolicy` · `SessionCodec` · `AuthController` · `UserRepository` ([auth.md](auth.md)) |
| `profile` | — | `ProfileDoc` · `ProfileStore` (S3의 확정 프로파일 읽기) |
| `ai` | — | `AiApiClient`(I1~I7 호출 · 오류 변환) · `ProfileFinalizer`(I4, B3 · B4 공용) |
| `aws` | — | `AwsClients`(SDK 클라이언트 · 시간 한도) · `DynamoJson`(항목 ↔ record) · `S3Keys`(키 규칙 · 존재 확인) · `ShadowClient`(named Shadow 세 가지 모드) |
| `common` | — | `ApiException` · `ErrorCode` · `Problem` · `RequestContext` · `IdempotencyService` · `AuthenticatedUser` · `Ids` · `RateLimiter` |
| `common.web` | — | `RequestIdFilter` · `EdgeSecretFilter` · `RateLimitFilter` · `ClientIp` · `ProblemHandler` · `ProblemWriter` · `ErrorPageController` · `IdempotentRequests` |
| `config` | — | `AutobridgeProperties`(설정 전부) · `AwsSettings`(aws 필수 값 검사) · `JacksonConfig` · `ProfileChecks` |
| `health` | — | `DownstreamHealth` (health group `downstream`) |

### 계층 규칙

- 요청은 controller → service → repository 순서로 내려간다. repository는 service · controller를 부르지 않는다.
- HTTP 타입(`HttpServletRequest` · `ResponseEntity`)은 컨트롤러와 필터(`common.web` · `auth`)만 쓴다. 서비스 · 저장소는 이 타입을 받지 않는다.
  - 요청 ID · 경로는 `RequestIdFilter`가 MDC에 넣은 값을 `common/RequestContext`로 읽는다.
  - 로그인 사용자는 `common/AuthenticatedUser`로 읽는다. 구현은 `auth`의 세션 사용자다.
  - 멱등 처리는 서비스 쪽 `IdempotencyService.run(Key, body, Supplier<StoredResponse>)`와 웹 쪽 `common.web.IdempotentRequests`(헤더에서 키를 만들고 결과를 `ResponseEntity`로 바꿈)로 나눈다.
- 기능 패키지 사이에 순환이 없다. `common`은 `auth` · `job` · `device` · `control`을 모른다(`AuthenticatedUser` 인터페이스로 끊음).
- `@RestController` 클래스 이름은 `…Controller`로 끝난다.
- 이 규칙은 ArchUnit 시험 `ArchitectureTest`가 지킨다.

### 요청 · 응답 타입

- 요청 · 응답 · 저장 항목은 손으로 쓴 Java record다. 상태 · 역할 · 결정 · 종류 같은 값은 enum이고, 값은 계약의 enum(1.8.0부터)과 같다.
- OpenAPI 생성기 대신 손 record를 쓴 이유: Java 생성기는 record가 아닌 POJO와 Jackson 2 의존을 끌어온다. 또 계약의 "필수지만 null 허용" 칸과 int32 엄격 검사를 어차피 따로 처리해야 한다.
- 대신 모양은 시험이 지킨다. `RequestTypesContractTest`는 계약 예시 요청이 record로 읽히는지와 `ErrorCode` 값이 계약 `Problem.code` enum과 같은지를 보고, 응답은 `*ContractTest`가 계약 스키마로 검사한다.
- JSON은 Boot가 만든 Jackson 3 `JsonMapper` 하나로 HTTP 본문 · 저장소 · 멱등 해시를 모두 처리한다. 자동 타입 변환은 막아 둔다(`config/JacksonConfig`, [요청 검사](conventions.md#요청-검사)).

### 주요 클래스

| 클래스 | 하는 일 |
|---|---|
| `common.web/ProblemHandler` · `ProblemWriter` · `ErrorPageController` | 모든 오류를 계약 Problem(`code` · `requestId`)으로 |
| `common/IdempotencyService` · `common.web/IdempotentRequests` | `Idempotency-Key` 처리 (`autobridge_idempotency`) |
| `common.web/RateLimitFilter` · `common/RateLimiter` | 메모리 토큰 버킷 요청 수 제한 |
| `common.web/RequestIdFilter` · `EdgeSecretFilter` | 요청 ID, 공개 입구 비밀 확인 |
| `auth/SecurityConfig` | 보안 체인 · 관리자 전용 경로 · Google 로그인 처리 |
| `ai/AiApiClient` | ai-api 호출 · 오류 변환 ([conventions.md](conventions.md#ai-api에서-넘어오는-오류)) |
| `aws/AwsClients` · `ShadowClient` · `S3Keys` | SDK 클라이언트(시간 한도), Shadow 세 가지 모드, S3 존재 확인 |
| `job/JobLauncher` · `PipelineStarter` | 작업 저장 · 시작, Step Functions 또는 로컬 파이프라인 시작 |
| `device/DeviceProvisioner` | 설비 연결 → Thing → config Shadow (B3 · F4) |
| `approval/ApprovalService` | B3 승인 단계 |
| `artifact/ArtifactService` · `ArtifactStore` | B4 서명, 산출물 쓰기 |
| `control/ControlService` · `ShadowCommandReconciler` | E4 결정 · E3 결과 확인 |
| `health/DownstreamHealth` | 하위 서비스 상태 확인 |

## 실행

준비: JDK 21. 통합 시험(`integrationTest`)과 로컬 저장소에는 실행 중인 Docker가 필요하다.

```bash
# 저장소 · ai-api · 게이트웨이 · 가상 미터 · backend까지 한 번에 (레포 최상위에서)
scripts/dev.sh

# backend만 — DynamoDB Local(:8001) · S3 호환 저장소(:9000)가 떠 있어야 한다
docker compose up -d               # 저장소 + 테이블 · 버킷 시드 (레포 최상위)
cd backend
./gradlew bootRun --args='--spring.profiles.active=local'
curl -s localhost:8080/api/actuator/health/liveness   # 프로세스만 (ai-api 없이도 UP)
```

- 주소: `http://localhost:8080/api`. 상태 확인 `/api/actuator/health`(로그인 없이), 로드 밸런서용 `/api/actuator/health/liveness`, 하위 서비스 확인 `/api/actuator/health/downstream`([configuration.md](configuration.md#상태-확인)). `/api/actuator/health`는 하위 서비스 항목까지 합친 값이라 ai-api 없이 띄우면 DOWN일 수 있다. 프로세스만 보려면 `liveness`를 본다.
- local 프로필에서는 개발용 로그인으로 세션을 받는다 — [auth.md](auth.md#개발용-로그인-local-프로필만).
- 문서 읽기 · Agent를 실제로 돌리려면 ai-api(:8000)도 떠 있어야 한다(`scripts/dev.sh`가 함께 띄움).
- "backend만" 띄우면 `AUTOBRIDGE_EDGE_URL`이 비어 있어 Shadow가 프로세스 메모리 모드가 된다. 그러면 C4 · E4 · B3의 Shadow 쓰기가 게이트웨이에 닿지 않는다. 게이트웨이(:8090)와 함께 쓰려면 `AUTOBRIDGE_EDGE_URL=http://localhost:8090`을 넣고 띄운다. `scripts/dev.sh`는 이 값을 넣는다.

## 시험 · 검사

| 명령 (`backend/`에서) | 하는 일 |
|---|---|
| `./gradlew test` | 단위 시험 + HTTP 동작 시험 + 구조 시험 (`integration` · `contract` 태그 제외) |
| `./gradlew integrationTest` | `@Tag("integration")` — Testcontainers DynamoDB Local로 조건부 쓰기 · 커서 · 동시 멱등 · 동시 승인 |
| `./gradlew contractTest` | `@Tag("contract")` — 응답 · 요청을 `docs/contracts/`의 OpenAPI · 메시지 스키마로 검사. 다른 계약 폴더는 `-PcontractsDir=<경로>` |
| `./gradlew spotlessCheck` · `spotlessApply` | 서식 검사 · 맞추기 (google-java-format, `*.gradle.kts` · `*.toml` · `*.yml` 줄 끝) |
| `./gradlew jacocoTestReport` | 커버리지 보고서 (XML) |
| `./gradlew bootJar` | `build/libs/app.jar` — `Dockerfile`이 이 파일을 복사 |

CI와 같은 검사는 레포 최상위의 `scripts/check.sh backend`(`spotlessCheck test integrationTest contractTest bootJar`)다.

| 시험 층 | 예 |
|---|---|
| 단위 | 서비스 규칙 · 상태 계산 · CSV · 토큰 버킷 · 세션 · 허용 목록(공용 판정 사례 포함) · ai-api 오류 변환 · 멱등 |
| HTTP | `HttpBehaviorTest` · `AwsProfileTest` — Problem 모양(잘못된 JSON · 404 · 405 · 415) · 틀린 본문 칸 경로 · member의 관리자 API 403 · 입구 비밀 · 요청 수 제한 · health group `downstream` · aws에서 개발용 로그인 없음 · 필수 설정 누락 시 기동 실패 |
| 구조 | `ArchitectureTest` — 패키지 순환 없음 · `common`이 기능 패키지를 모름 · 서비스 · 저장소에 HTTP 타입 없음 · 저장소가 서비스를 부르지 않음 |
| 통합 | `DynamoDbIntegrationTest` |
| 계약 | `*ContractTest` · `RequestTypesContractTest` · `PublicContractHttpTest` · `ContractPendingTest`(`src/test/resources/contract-pending.txt` = 아직 HTTP로 검사하지 않은 operation 목록) |

## 프로필

| 프로필 | 쓰는 곳 | 요약 |
|---|---|---|
| `local` | 개발 PC · compose | 개발용 로그인, 로컬 저장소 주소, 가상 미터 `*`, 요청 수 제한 꺼짐. ECS 안에서는 시작을 멈춤 |
| `aws` | ECS Fargate | Google 로그인, JSON 로그, 필수 값이 비거나 로컬 전용 값이 있으면 시작 실패 |

기본 프로필이 없어서 프로필 없이 띄우면 시작하지 않는다. 환경 변수 전체는 [configuration.md](configuration.md).

## 왜 이렇게 구성했나

- **Spring Boot on ECS Fargate**: API 서버는 오래 떠 있는 Spring Boot, AI 일은 FastAPI · Lambda · AgentCore로 나눴다. 팀 역량과 실행 특성(짧은 요청 응답 vs 긴 AI 처리)이 달라서다. API Gateway + Lambda는 쓰지 않는다.
- **RFC 9457 Problem Details + `code` · `requestId`, JSON camelCase**: 표준 형식이라 도구 지원을 받고, 화면은 `code`로 분기한다. 자체 오류 봉투 형식은 쓰지 않는다.
- **요청 수 제한은 backend 메모리 토큰 버킷**: 인스턴스 1개 구성에서 비용 없이 로그인 사용자 · AI 호출 단위로 정확하게 막는다. CloudFront WAF 속도 규칙은 두지 않는다.
- **서버 세션 없음**: 세션 · 로그인 시작 정보를 서명 쿠키에 둬서 인스턴스 수와 상관없이 동작한다.
- **기능별 패키지 + 손 record**: API 묶음마다 패키지를 두어 어디를 고칠지 바로 보이게 했다. 타입은 계약 시험으로 지키므로 생성기 없이도 계약과 어긋나면 바로 드러난다.

## 알려진 한계

- 요청 수 제한 · 제어 명령의 설비 잠금이 프로세스 안이다. 배포 중 인스턴스 2개가 겹치는 짧은 동안은 인스턴스 사이를 막지 않는다.
