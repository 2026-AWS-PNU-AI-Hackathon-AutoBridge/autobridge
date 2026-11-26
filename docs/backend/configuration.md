# 설정 · 프로필

모든 설정은 환경 변수로 받는다. 키 정의는 `backend/src/main/resources/application.yml`(공통) · `application-local.yml` · `application-aws.yml`에 있고, 로컬 예시는 `backend/.env.example`이다.

코드에서는 `autobridge.*` 설정 전부를 record 하나 `config/AutobridgeProperties`(`@ConfigurationProperties("autobridge")`)로 읽고, 서비스는 이 record를 주입받는다. aws 프로필의 필수 값 검사는 따로 `config/AwsSettings`가 한다.

## 프로필

기본 프로필이 없다. `SPRING_PROFILES_ACTIVE`로 `local` 또는 `aws`를 꼭 켠다. 공통 기본값은 닫힌 쪽(Google 인증 · 빈 세션 키)이라 프로필 없이 띄우면 세션 키가 없어 시작하지 않는다.

| 프로필 | 쓰는 곳 | 바뀌는 것 |
|---|---|---|
| `local` | 개발 PC · compose | 개발용 로그인(`AUTOBRIDGE_AUTH_MODE=dev`), 고정 세션 키 · 내부 토큰, 로컬 저장소 주소 기본값, 가상 미터 `*`, 요청 수 제한 꺼짐. ECS 안(`ECS_CONTAINER_METADATA_URI_V4` 또는 `AWS_EXECUTION_ENV=AWS_ECS…`)에서 켜지면 시작을 멈춘다 |
| `aws` | ECS Fargate | Google 로그인, 구조화 로그(ECS JSON 한 줄, MDC `requestId`가 칸으로). `AwsSettings`가 시작할 때 필수 값을 검사하고 하나라도 틀리면 시작하지 않는다 |

### aws 프로필 시작 검사 (`config/AwsSettings`)

| 값 | 조건 |
|---|---|
| `AUTOBRIDGE_AUTH_MODE` | `google`만 |
| `AUTOBRIDGE_SESSION_KEY` | 32자 이상 |
| `AUTOBRIDGE_BUCKET` · `AUTOBRIDGE_SFN_PIPELINE_ARN` · `AUTOBRIDGE_IOT_ENDPOINT` · `AUTOBRIDGE_INTERNAL_TOKEN` · `AUTOBRIDGE_AI_API_URL` · `AUTOBRIDGE_EDGE_SECRET` | 비어 있지 않음 |
| `AUTOBRIDGE_PUBLIC_URL` | `https://…` |
| `AUTOBRIDGE_METER_DEVICES` | `*` 금지 (설비를 명시) |
| `AUTOBRIDGE_DYNAMODB_ENDPOINT` · `AUTOBRIDGE_S3_ENDPOINT` | 비어 있어야 함 (AWS 기본 끝점) |
| `AUTOBRIDGE_S3_PUBLIC_ENDPOINT` | 비어 있어야 함 (로컬 전용 — 값이 있으면 고정 자격 증명으로 서명) |

비어 있으면 코드가 조용히 로컬 경로(메모리 Shadow · ai-api 로컬 파이프라인 · 개발용 키)로 가고, 로컬 전용 값이 남아 있으면 운영에서 가짜 자격 증명 · 로컬 주소를 쓰게 되므로 시작 자체를 막는다.

## 환경 변수

"aws 필수"는 `AwsSettings` 검사 대상이다. "공통 기본값"은 `application.yml`, "local 기본값"은 `application-local.yml` 값이다.

### 실행 · 인증

| 환경 변수 | 설정 키 | 공통 기본값 | local 기본값 | aws 필수 | 설명 |
|---|---|---|---|---|---|
| `SPRING_PROFILES_ACTIVE` | — | (없음) | — | ✓ | `local` 또는 `aws` |
| `PORT` | `server.port` | `8080` | | | HTTP 포트 |
| `AWS_REGION` | `aws.region` | `ap-northeast-2` | | | AWS 리전 |
| `AUTOBRIDGE_AUTH_MODE` | `autobridge.auth-mode` | `google` | `dev` | ✓ (`google`) | `dev`면 개발용 로그인, 쿠키 `Secure` 없음 |
| `AUTOBRIDGE_SESSION_KEY` | `autobridge.session-key` | (빈 값) | 개발용 고정 키 | ✓ | 세션 · 로그인 시작 쿠키 서명 키, 32자 이상 |
| `GOOGLE_CLIENT_ID` · `GOOGLE_CLIENT_SECRET` | `spring.security.oauth2.client.registration.google.*` | (빈 값) | | (google 모드) | Google OAuth 클라이언트 (`application-aws.yml`) |
| `AUTOBRIDGE_PUBLIC_URL` | `autobridge.public-url` | (빈 값) | `http://localhost:3000` | ✓ | 화면 주소. OAuth 콜백 주소 = 이 값 + `/api/login/oauth2/code/google` |
| `AUTOBRIDGE_ADMIN_EMAILS` | `autobridge.admin-emails` | (빈 값) | | | 관리자(admin) 이메일 목록 |
| `AUTOBRIDGE_ALLOWED_EMAILS` | `autobridge.allowed-emails` | (빈 값) | | | member로 받을 이메일 목록 |
| `AUTOBRIDGE_ALLOWED_DOMAINS` | `autobridge.allowed-domains` | (빈 값) | | | member로 받을 도메인 목록. 이메일 · 도메인이 둘 다 비면 관리자만 로그인 |
| `AUTOBRIDGE_EDGE_SECRET` | `autobridge.edge-secret` | (빈 값) | | ✓ | 입구 프록시가 `X-Edge-Secret`으로 붙이는 값. 비면 검사하지 않음 |

목록 값은 쉼표 · 공백 · 줄바꿈으로 나누고 빈 토큰은 버린다([auth.md](auth.md#역할)).

### 저장소 · 연동

| 환경 변수 | 설정 키 | 공통 기본값 | local 기본값 | aws 필수 | 설명 |
|---|---|---|---|---|---|
| `AUTOBRIDGE_BUCKET` | `autobridge.bucket` | (빈 값) | `autobridge-local` | ✓ | 데이터 버킷 |
| `AUTOBRIDGE_TABLE_PREFIX` | `autobridge.table-prefix` | `autobridge_` | | | DynamoDB 테이블 이름 접두사 |
| `AUTOBRIDGE_SITE` | `autobridge.site` | `main` | | | 작업 · 설비 · 알림의 사이트(파티션 키) |
| `AUTOBRIDGE_DYNAMODB_ENDPOINT` | `autobridge.dynamodb-endpoint` | (빈 값) | `http://localhost:8001` | 비워야 함 | DynamoDB Local 주소 (값이 있으면 고정 자격 증명 `local`) |
| `AUTOBRIDGE_S3_ENDPOINT` | `autobridge.s3-endpoint` | (빈 값) | `http://localhost:9000` | 비워야 함 | S3 호환 저장소 주소 (path-style) |
| `AUTOBRIDGE_S3_PUBLIC_ENDPOINT` | `autobridge.s3-public-endpoint` | (빈 값) | `http://localhost:9000` | 비워야 함 | **로컬 전용.** 미리 서명 주소에 쓰는 브라우저가 닿는 S3 호환 저장소 주소. 값이 있으면 고정 자격 증명 `local`/`local`과 path-style로 서명한다. 비면 AWS 기본 S3 주소로 서명 |
| `AUTOBRIDGE_SFN_PIPELINE_ARN` | `autobridge.sfn-pipeline-arn` | (빈 값) | | ✓ | 파이프라인 상태 머신 ARN. 비면 ai-api I7 로컬 파이프라인 |
| `AUTOBRIDGE_AI_API_URL` | `autobridge.ai-api-url` | (빈 값) | `http://localhost:8000` | ✓ | ai-api 주소 |
| `AUTOBRIDGE_INTERNAL_TOKEN` | `autobridge.internal-token` | (빈 값) | `local-dev-token` | ✓ | ai-api · 게이트웨이 내부 호출의 `X-Internal-Token`. 비면 ai-api 호출이 502 |
| `AUTOBRIDGE_IOT_ENDPOINT` | `autobridge.iot-data-endpoint` | (빈 값) | | ✓ | IoT 데이터 끝점. 있으면 IoT Core Shadow · CreateThing |
| `AUTOBRIDGE_EDGE_URL` | `autobridge.edge-url` | (빈 값) | | | 게이트웨이 주소. IoT 끝점이 없을 때 `/local/shadow`로 Shadow를 읽고 쓴다. 상태 확인 `edgeGateway`도 이 주소의 `/health`를 본다. 로컬은 `scripts/dev.sh`가 `http://localhost:8090`을 넣는다 |
| `AUTOBRIDGE_METER_DEVICES` | `autobridge.meter-devices` | (빈 값) | `*` | `*` 금지 | 가상 미터 설비 deviceId 목록(쉼표로 나누고 앞뒤 공백 · 빈 값은 버려 집합으로 읽음). C4 · C7 · E4가 이 설비에만 쓴다. `*`는 로컬 전용(모든 설비) |

Shadow 모드: `AUTOBRIDGE_IOT_ENDPOINT`가 있으면 IoT Core, 없고 `AUTOBRIDGE_EDGE_URL`이 있으면 게이트웨이 `/local/shadow`, 둘 다 없으면 프로세스 메모리(시험 · backend만 혼자 띄울 때). 메모리 모드에서는 C4 · E4 · B3이 쓴 Shadow 값이 게이트웨이에 닿지 않는다.

### 요청 수 제한

| 환경 변수 | 설정 키 | 공통 기본값 | local 기본값 |
|---|---|---|---|
| `AUTOBRIDGE_RATE_LIMIT_ENABLED` | `autobridge.rate-limit.enabled` | `true` | `false` |
| `AUTOBRIDGE_RATE_LIMIT_WRITE_PER_MINUTE` | `autobridge.rate-limit.write-per-minute` | `30` | |
| `AUTOBRIDGE_RATE_LIMIT_AI_PER_MINUTE` | `autobridge.rate-limit.ai-per-minute` | `5` | |
| `AUTOBRIDGE_RATE_LIMIT_AI_PER_DAY` | `autobridge.rate-limit.ai-per-day` | `100` | |
| `AUTOBRIDGE_RATE_LIMIT_LOGIN_PER_MINUTE` | `autobridge.rate-limit.login-per-minute` | `10` | |

대상과 동작은 [conventions.md](conventions.md#요청-수-제한).

### 상태 확인

| 환경 변수 | 설정 키 | 공통 기본값 | 설명 |
|---|---|---|---|
| `AUTOBRIDGE_HEALTH_TIMEOUT` | `autobridge.health.timeout` | `2s` | health group `downstream`의 항목 하나당 시간 한도 (Spring `Duration` 형식, 예: `2s` · `500ms`) |

| 경로 (로그인 없이) | 보는 것 | 쓰는 곳 |
|---|---|---|
| `/api/actuator/health/liveness` | 프로세스만 (하위 서비스와 상관없음) | 로드 밸런서 |
| `/api/actuator/health/readiness` | 준비 상태 (Spring 기본) | — |
| `/api/actuator/health` | 등록된 모든 항목의 종합 (Spring 기본 — `downstream` 네 항목도 들어감) | 사람 · 로컬 확인 |
| `/api/actuator/health/downstream` | `aiApi`(ai-api `GET /health`) · `edgeGateway`(게이트웨이 `GET /health`, `AUTOBRIDGE_EDGE_URL`이 없으면 UNKNOWN) · `dynamoDb`(`autobridge_idempotency` GetItem 한 번) · `s3Storage`(버킷 `profiles/` 목록 1개) | 배포 뒤 스모크 L2 |

- `downstream`은 항목마다 `AUTOBRIDGE_HEALTH_TIMEOUT` 안에 답해야 UP이다. 하나라도 DOWN이면 503이다. 실패 세부에는 예외 종류만 남기고 주소 · 계정 정보는 내보내지 않는다.
- `downstream`은 liveness에 넣지 않는다. 하위 서비스가 죽었다고 backend 작업이 다시 시작되면 안 되기 때문이다.
- 구현: `health/DownstreamHealth`.

## AWS에서 값이 들어오는 곳

ECS 작업 정의(`infra/lib/stacks/backend.ts`)가 넣는다.

| 출처 | 환경 변수 |
|---|---|
| 작업 정의 고정 값 | `SPRING_PROFILES_ACTIVE=aws` · `AUTOBRIDGE_BUCKET` · `AUTOBRIDGE_TABLE_PREFIX` · `AUTOBRIDGE_AI_API_URL`(`http://ai-api:8000`, Service Connect) · `AUTOBRIDGE_EDGE_URL` · `AUTOBRIDGE_PUBLIC_URL` · `AUTOBRIDGE_AUTH_MODE=google` · `AUTOBRIDGE_SFN_PIPELINE_ARN` · `AUTOBRIDGE_IOT_ENDPOINT` |
| Secrets Manager | `autobridge/google-oauth`(키 `GOOGLE_CLIENT_ID` · `GOOGLE_CLIENT_SECRET`) · `autobridge/session-key` → `AUTOBRIDGE_SESSION_KEY` · `autobridge/admin-emails` → `AUTOBRIDGE_ADMIN_EMAILS` · `autobridge/edge-secret` → `AUTOBRIDGE_EDGE_SECRET` · `autobridge/internal-token` → `AUTOBRIDGE_INTERNAL_TOKEN` |
| SSM 파라미터 | `/autobridge/meter-devices` → `AUTOBRIDGE_METER_DEVICES` · `/autobridge/allowed-emails` → `AUTOBRIDGE_ALLOWED_EMAILS` · `/autobridge/allowed-domains` → `AUTOBRIDGE_ALLOWED_DOMAINS` |

- SSM 목록은 재배포 없이 값만 바꾸고 ECS 작업을 새로 띄우면 반영된다. 빈 목록은 `,`로 둔다(SSM은 빈 값을 받지 않는다).

## 그 밖의 고정 설정 (`application.yml`)

| 설정 | 값 | 이유 |
|---|---|---|
| `server.servlet.context-path` | `/api` | 공개 계약 `servers: /api` |
| `server.shutdown` · `spring.lifecycle.timeout-per-shutdown-phase` | `graceful` · `25s` | ECS stopTimeout 안에 진행 중 요청을 끝냄 |
| `spring.mvc.problemdetails.enabled` | `false` | 계약 Problem은 `common.web/ProblemHandler`가 만든다 |
| `spring.jackson.default-property-inclusion` | `always` | null 칸도 항상 보냄 |
| `spring.jackson.time-zone` | `UTC` | |
| `management.endpoint.health.probes.enabled` | `true` | `/api/actuator/health/liveness` · `/readiness` |
| `management.endpoint.health.group.downstream.include` | `aiApi,edgeGateway,dynamoDb,s3Storage` | [상태 확인](#상태-확인) |
| `logging.pattern.correlation` | `[%X{requestId:-}] ` | 글 로그에 요청 ID |

- 상태 확인: 로드 밸런서는 `/api/actuator/health/liveness`(의존 서비스와 상관없이 프로세스만)를 본다. `/api/actuator/health/**`는 로그인 없이 열려 있다([상태 확인](#상태-확인)).
- JSON: Jackson 3 하나만 쓰고(`config/JacksonConfig`), 요청 본문의 자동 타입 변환을 막는다([conventions.md](conventions.md#요청-검사)).
- 컨테이너(`backend/Dockerfile`): `eclipse-temurin:21-jre`(digest 고정), 비루트 사용자, `JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError"`, `build/libs/app.jar`를 복사.
