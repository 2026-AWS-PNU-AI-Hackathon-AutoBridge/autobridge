# 앱과의 약속

인프라가 각 앱(backend · ai · frontend)에 **제공하는 것**과 앱에 **기대하는 것**이다. 이 표를 바꾸면 해당 앱 코드도 같은 PR에서 바꾼다. 계약(API · 메시지 · 테이블 정의)은 [계약 문서](../contracts/README.md)에 있다.

## 제공하는 것

### 환경 변수

ECS 작업 · Lambda · AgentCore Runtime에 CDK가 넣는 값이다. 값의 출처와 예시는 [configuration.md](configuration.md#환경-변수)에 있다.

| 받는 곳 | 일반 값 | 비밀 · 운영 목록 (작업 시작 때 주입) |
|---|---|---|
| backend (`autobridge-backend`) | `AUTOBRIDGE_ENV` · `AWS_REGION` · `AUTOBRIDGE_SITE` · `SPRING_PROFILES_ACTIVE` · `AUTOBRIDGE_BUCKET` · `AUTOBRIDGE_TABLE_PREFIX` · `AUTOBRIDGE_AI_API_URL` · `AUTOBRIDGE_EDGE_URL` · `AUTOBRIDGE_PUBLIC_URL` · `AUTOBRIDGE_AUTH_MODE` · `AUTOBRIDGE_SFN_PIPELINE_ARN` · `AUTOBRIDGE_IOT_ENDPOINT` | `GOOGLE_CLIENT_ID` · `GOOGLE_CLIENT_SECRET` · `AUTOBRIDGE_SESSION_KEY` · `AUTOBRIDGE_ADMIN_EMAILS` · `AUTOBRIDGE_EDGE_SECRET` · `AUTOBRIDGE_INTERNAL_TOKEN` · `AUTOBRIDGE_METER_DEVICES` · `AUTOBRIDGE_ALLOWED_EMAILS` · `AUTOBRIDGE_ALLOWED_DOMAINS` |
| ai-api (`autobridge-ai-api`) | `AUTOBRIDGE_ENV` · `AWS_REGION` · `AUTOBRIDGE_SITE` · `AUTOBRIDGE_BUCKET` · `AUTOBRIDGE_TABLE_PREFIX` · `AUTOBRIDGE_IOT_MODE` · `AUTOBRIDGE_IOT_ENDPOINT` · `AUTOBRIDGE_EDGE_URL` · `AUTOBRIDGE_REPAIR_RUNTIME_ARN` · `AUTOBRIDGE_OPS_RUNTIME_ARN` | `AUTOBRIDGE_INTERNAL_TOKEN` |
| 게이트웨이 (`autobridge-edge`) | `AUTOBRIDGE_ENV` · `AWS_REGION` · `AUTOBRIDGE_SITE` · `AUTOBRIDGE_BUCKET` · `AUTOBRIDGE_TABLE_PREFIX` · `AUTOBRIDGE_IOT_MODE` · `AUTOBRIDGE_IOT_ENDPOINT` · `AUTOBRIDGE_EDGE_URL` | `AUTOBRIDGE_INTERNAL_TOKEN` |
| 가상 미터 (`autobridge-meter`) | `AUTOBRIDGE_ENV` · `AWS_REGION` · `AUTOBRIDGE_SITE` · `AUTOBRIDGE_BUCKET` · `AUTOBRIDGE_TABLE_PREFIX` · `AUTOBRIDGE_IOT_MODE` · `AUTOBRIDGE_IOT_ENDPOINT` · `AUTOBRIDGE_EDGE_URL` · `AUTOBRIDGE_METER_PORT` | `AUTOBRIDGE_METER_DEVICES` |
| 파이프라인 · 경보 Lambda | `AUTOBRIDGE_ENV` · `AUTOBRIDGE_BUCKET` · `AUTOBRIDGE_TABLE_PREFIX` · `AUTOBRIDGE_SITE` · `AUTOBRIDGE_REPAIR_RUNTIME_ARN` · `AUTOBRIDGE_OPS_RUNTIME_ARN` | — |
| AgentCore Runtime | `AUTOBRIDGE_ENV` · `AUTOBRIDGE_AGENT` · `AUTOBRIDGE_BUCKET` · `AUTOBRIDGE_TABLE_PREFIX` · `AUTOBRIDGE_SITE` | — |

화면(frontend)은 환경 변수를 받지 않는다. 빌드 때 `frontend/.env.production`의 `VITE_API_BASE=/api`로 같은 주소의 `/api`를 부른다.

### 서비스 주소

| 주소 | 무엇 |
|---|---|
| `https://<도메인>/` | 화면 (CloudFront → 웹 버킷). 도메인은 `infra/lib/config/env.ts` `PUBLIC_URL` |
| `https://<도메인>/api/*` | backend (CloudFront → ALB → 8080). backend는 `server.servlet.context-path=/api`로 받는다 |
| `http://ai-api:8000` | ai-api 내부 API (Service Connect, `X-Internal-Token`) |
| `http://edge-gateway:8090` | 게이트웨이 HTTP (장치 식별 `/identify`) |
| `virtual-meter:5020` | 가상 미터 Modbus TCP |
| `arn:aws:states:ap-northeast-2:<계정>:stateMachine:autobridge-pipeline` | 파이프라인 (backend `StartExecution`) |

### 테이블

계약 [`docs/contracts/dynamodb-tables.json`](../contracts/dynamodb-tables.json)의 16개 테이블을 그대로 만든다(이름 · 키 · 키 타입 · TTL · GSI). 모두 온디맨드 · PITR · 삭제 보호 · `RETAIN`이다. 테이블별 칸과 소유는 [테이블 · 키 문서](../backend/data-model.md)에 있다.

이름 접두사는 `autobridge_`이고(`AUTOBRIDGE_TABLE_PREFIX`), IAM 권한도 `table/autobridge_*`로 묶여 있어 다른 접두사를 쓰면 권한이 맞지 않는다.

### 데이터 버킷

버킷 `autobridge-aws-{account}`(`AUTOBRIDGE_BUCKET`, 로컬은 `autobridge-local`). 브라우저는 backend가 준 미리 서명 주소로만 접근한다.

| 경로 | 쓰는 쪽 | 읽는 쪽 | 무엇 |
|---|---|---|---|
| `uploads/{docKey}/source.{ext}` | 브라우저 (미리 서명 PUT) | ai | 올린 매뉴얼 · 음성 |
| `pages/{docKey}/p{n}.png` · `p{n}.txt` | ai | backend (미리 서명 GET) · 수리 · 운영 Agent | 근거 쪽 그림 · 글자 |
| `jobs/{jobId}/extract.json` · `profile.draft.json` | ai | ai | 중간 결과 |
| `profiles/{profileId}/v{n}/profile.json` | ai | backend · 게이트웨이 · 운영 Agent | 확정 프로파일 |
| `profiles/{profileId}/v{n}/artifacts/*` | backend | backend (미리 서명 GET) | 산출물(`points.csv` · `bacnet_objects.csv` · `integration_spec.pdf`) |
| `diagnoses/{deviceId}/{ts}.png` | 운영 Agent | backend (미리 서명 GET) | 진단 그래프 |
| `eval/manuals/*` | 사람 | ai PR 정확도 회귀 (`autobridge-ci-eval`) | 채점용 매뉴얼 (공개 레포에 두지 않음) |

권한이 여는 범위: backend는 버킷 안 Get · Put과 `uploads/` · `pages/` · `profiles/` · `jobs/` 나열, ai-api · Lambda는 버킷 전체 Get · Put · List, 게이트웨이는 `profiles/*` 읽기만, Agent는 [resources.md](resources.md#권한) 표대로이다.

### IoT

IoT Core는 MQTT over WebSocket + SigV4(작업 역할)로 붙는다. IoT 정책 · 인증서가 없다.

| 종류 | 이름 | 누가 만듦 · 씀 |
|---|---|---|
| Thing | `autobridge-gateway-main` | IoT 스택이 미리 만듦 (게이트웨이 자신) |
| Thing | `autobridge-{deviceId}` | backend가 설비 등록 때 만듦 (`iot:CreateThing`) |
| 주제 | `autobridge/{site}/{deviceId}/telemetry` | 게이트웨이가 발행 (권한은 `autobridge/main/*`) |
| 규칙 | `autobridge_telemetry_rule` | `SELECT *, tsMs/1000 + 86400 AS ttl FROM 'autobridge/+/+/telemetry'` → DynamoDB `autobridge_telemetry` |
| 규칙 | `autobridge_alarm_rule` | 경보 비트(`alarms.pf` · `alarms.freq` · `alarms.thd`) 또는 `status = 'out_of_range'` → Lambda `autobridge-alert:live` |
| named Shadow | `config` | backend desired → 게이트웨이 reported |
| named Shadow | `command` | backend desired(승인된 제어) → 게이트웨이 reported |
| named Shadow | `twin` | backend desired → 가상 미터 reported (게이트웨이도 구독) |
| MQTT client ID | `autobridge-edge` · `autobridge-meter` | 게이트웨이 · 가상 미터 (역할이 이 ID로만 Connect 허용) |
| 데이터 끝점 | `iot:Data-ATS` | IoT 스택이 조회해 `AUTOBRIDGE_IOT_ENDPOINT`로 줌 |

### 권한

앱별 IAM 권한 요약은 [resources.md](resources.md#권한)에 있다. 앱이 새 AWS API를 부르려면 그 스택 코드의 권한을 같은 PR에서 더한다(IAM 변경 PR에는 `security-change` 라벨이 필요 — [ci-cd.md](ci-cd.md#pr-검사)).

## 기대하는 것

### 이미지

ECR 저장소는 Bootstrap 스택이 만든다(태그 변경 불가 · 최근 20개 보관 · 푸시할 때 스캔). 태그는 **커밋 SHA**이고 앱 CI가 올린다.

| ECR 저장소 | 빌드 위치 | 플랫폼 | 쓰는 곳 | 이미지가 지킬 것 |
|---|---|---|---|---|
| `autobridge-backend` | `backend/Dockerfile` | linux/amd64 | ECS `autobridge-backend` | 8080에서 받음, `/api/actuator/health/liveness` 200, 시작 120초 안, SIGTERM 뒤 40초 안에 종료 |
| `autobridge-ai-api` | `ai/docker/api/Dockerfile` | linux/amd64 | ECS `autobridge-ai-api` | 8000에서 받음, 토큰 없는 `GET /health`, 이미지에 `python` 있음(컨테이너 상태 확인) |
| `autobridge-edge` | `ai/docker/edge/Dockerfile` | linux/amd64 | ECS `autobridge-edge` | 8090 HTTP, MQTT client ID `autobridge-edge` |
| `autobridge-meter` | `ai/docker/meter/Dockerfile` | linux/amd64 | ECS `autobridge-meter` | Modbus TCP 5020, MQTT client ID `autobridge-meter` |
| `autobridge-steps` | `ai/docker/steps/Dockerfile` | linux/amd64 | Lambda 10개 | Lambda 컨테이너 이미지. 명령 `autobridge_ai.pipeline.handlers.<이름>`(inspect · parse · standardize · validate · generate · twintest · repair · finish · fail · alert)이 핸들러 |
| `autobridge-agent-runtime` | `ai/docker/runtime/Dockerfile` | linux/arm64 | AgentCore Runtime 2개 | AgentCore HTTP 프로토콜, `AUTOBRIDGE_AGENT`(`repair` · `ops`)로 역할을 고름 |

### SSM 이미지 태그

앱 CI는 이미지를 올린 뒤 `/autobridge/<서비스>/image-tag`(String)에 커밋 SHA를 쓴다. CDK는 이 값을 cdk 컨텍스트 `tag:<서비스>`로 받아 템플릿에 넣는다([`infra/scripts/image-tags.sh`](../../infra/scripts/image-tags.sh)).

| 파라미터 | 쓰는 역할 |
|---|---|
| `/autobridge/backend/image-tag` | `autobridge-deploy-backend` |
| `/autobridge/ai-api/image-tag` · `/autobridge/edge/image-tag` · `/autobridge/meter/image-tag` · `/autobridge/steps/image-tag` · `/autobridge/agent-runtime/image-tag` | `autobridge-deploy-ai` |

값이 `none`이면 그 이미지가 아직 없다는 뜻이고, infra CI는 그 이미지를 쓰는 스택을 배포에서 뺀다. 여섯 파라미터가 모두 있어야 infra 배포가 돈다([deploy.md](deploy.md#4-ssm-초깃값)).

### 스모크가 보는 엔드포인트

[`infra/e2e/smoke.sh`](../../infra/e2e/smoke.sh). 아직 없는 것(화면 · 설비)은 건너뜀, 있는데 틀리면 실패이다.

| 레벨 | 검사 | 기대 |
|---|---|---|
| L0 | `GET /` | 200이고 HTML (403 · 404면 건너뜀) |
| L1 | `GET /api/actuator/health/liveness` | 200 |
| L1 | `GET /api/v1/me` (로그인 전) | 401 |
| L1 | `GET /api/oauth2/authorization/google` | 302 |
| L2 | `GET /api/actuator/health/downstream` | 200 (backend → ai-api 연결) |
| L2 | `autobridge-pipeline` 실행, 입력 `{"jobId": "smoke-<실행 ID>", "entry": "full", "fault": null, "deviceId": null, "dryRun": true}` | 150초 안에 `SUCCEEDED`. `dryRun`이면 Bedrock · Textract를 부르지 않고 테이블에 쓰지 않아야 함 |
| L2 | AgentCore Runtime `autobridge_repair` · `autobridge_ops` | `READY` |
| L2 | SSM `/autobridge/meter-devices`의 첫 설비 | `autobridge_telemetry`에 30초 안의 값(`tsMs`). 목록이 비면 건너뜀 |

HTTP 검사는 모두 입구 주소(`PUBLIC_URL`)로 하므로 `X-Edge-Secret`이 붙은 상태이다.
