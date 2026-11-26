# AutoBridge 기술 문서

이 폴더가 AutoBridge의 모든 기술 문서다. 팀 사이 약속은 `contracts/`, 각 부분이 남에게 제공하는 것과 기대하는 것은 부분별 폴더에 있다.

```text
docs/
├─ contracts/   API · 메시지 · 테이블 계약 (기계용 JSON + 사람용 명세)
├─ frontend/    화면 · 라우트 · API 사용 규칙
├─ backend/     공개 API · 인증 · 산출물 · 데이터 모델
├─ ai/          내부 API · 파이프라인 · Agent · 게이트웨이 · 가상 미터 · 문서 읽기 규칙
└─ infra/       AWS 스택 · 배포 · CI/CD · 설정 · 운영
```

## 무엇을 보면 되나

| 하려는 일 | 먼저 볼 문서 |
|---|---|
| 화면에서 새 API를 부른다 | [contracts](contracts/README.md) → [backend 공개 API](backend/api.md) → [frontend API 사용](frontend/api.md) |
| backend에 공개 API를 더한다 | [contracts](contracts/README.md) "바꾸는 법" → [backend](backend/README.md) · [backend 공통 규칙](backend/conventions.md) |
| backend가 AI 기능을 부른다 | [ai 내부 API](ai/api.md) · [ai 의존 관계](ai/dependencies.md) |
| 매뉴얼 읽기 · 표준화 규칙을 고친다 | [ai 문서 읽기](ai/features/reading.md) · [ai 평가](ai/features/evaluation.md) |
| 게이트웨이 · 가상 미터를 다룬다 | [ai 게이트웨이 · 가상 미터](ai/features/edge-meter.md) · [ai 메시지](ai/messages.md) |
| 테이블 칸을 읽거나 쓴다 | [데이터 모델](backend/data-model.md) · [contracts 테이블](contracts/README.md) |
| 새 환경 변수 · 비밀 · 권한이 필요하다 | [infra 설정](infra/configuration.md) · [infra 제공 · 기대](infra/interfaces.md) |
| AWS에 처음 배포한다 | [infra 첫 배포](infra/deploy.md) |
| CI 결과 · 자동 배포 · 롤백을 이해한다 | [infra CI/CD](infra/ci-cd.md) · [infra 운영](infra/operations.md) |

부분별 시작점: [frontend](frontend/README.md) · [backend](backend/README.md) · [ai](ai/README.md) · [infra](infra/README.md)

## 시스템 구성

| 구역 | 구성 요소 | 코드 |
|---|---|---|
| 입구 | DuckDNS → Elastic IP → EC2 Caddy(HTTPS) → CloudFront | `infra/` |
| 화면 | S3 웹 버킷 + CloudFront | `frontend/` |
| API | CloudFront `/api/*` → ALB → Spring Boot(ECS Fargate): 공개 API · Google 로그인 | `backend/` |
| AI | ai-api(FastAPI, Fargate) · 파이프라인 Lambda(Step Functions `autobridge-pipeline`) · AgentCore Runtime 2개(수리 · 운영) | `ai/` |
| 현장 | 게이트웨이 · 가상 미터(Fargate) ↔ IoT Core(MQTT · Shadow) | `ai/` |
| 저장 | DynamoDB 16개 · S3 데이터 버킷 | 정의는 `docs/contracts/` |
| 운영 | IoT 경보 규칙 · CloudWatch 경보 → `autobridge-alert` Lambda · SNS · EventBridge Scheduler(정기 시험) | `infra/` · `ai/` |

### 호출 방향

| 부르는 쪽 | 받는 쪽 | 방법 |
|---|---|---|
| frontend | backend | 공개 API `/api/v1/…`만. 같은 주소, 세션 쿠키 `AB_SESSION` · CSRF |
| backend | ai | 내부 API `http://ai-api:8000/v1/…` (Service Connect, `X-Internal-Token`) |
| backend | Step Functions | `StartExecution`(PipelineInput). 로컬은 ai-api I7(로컬 파이프라인 실행) |
| backend | IoT Core | Thing 생성 · config · twin · command Shadow |
| ai (파이프라인 · Agent) | Bedrock · Textract · AgentCore | 읽기 · 표준화 · 수리 · 진단 |
| 게이트웨이 | IoT Core | 최신 값 1초 → IoT 규칙 → `autobridge_telemetry` |

- ai는 backend를 부르지 않는다. 진행 상황과 결과는 테이블의 자기 칸에 쓰고, backend가 읽어 화면에 준다.
- frontend는 ai · AWS를 직접 부르지 않는다. 파일 업로드 · 내려받기만 backend가 준 미리 서명 주소로 S3를 쓴다.
- 반대 방향 호출이 필요해지면 계약을 바꿔 합의한다.

### 데이터 흐름

A1 · B3 · I4 같은 ID는 계약의 API · 메시지 번호다. 전체 표는 [contracts/README.md](contracts/README.md)에 있다.

- **연동 작업**: A1(업로드 주소 받기) → S3에 직접 업로드 → A4(작업 시작) → backend가 작업을 만들고 파이프라인 시작 → 단계 Lambda가 읽기 · 표준화 · 검사 · 생성 · 가상 시험(실패하면 수리 Agent) → 화면은 A5(작업 진행)를 2초마다 조회 → 검토(B2) → 승인(B3)에서 프로파일 확정(I4) · 산출물 · 설비 등록
- **현장 값**: 게이트웨이가 미터를 Modbus로 1초마다 읽어 MQTT로 보냄 → IoT 규칙 → `autobridge_telemetry` → C2(최신 값) · C3(그래프 기록)
- **제어**: 운영 Agent가 제안(pending) → 관리자 승인(E4) → backend가 command Shadow 기록 → 게이트웨이 실행 · reported → E3(제어 목록)에서 결과 · 감사 기록
- **경보**: 경보 비트 · 범위 벗어남 Telemetry → IoT 규칙 → `autobridge-alert`, CloudWatch 경보 → SNS → `autobridge-alert` → 운영 Agent 진단 → `autobridge_diagnoses` · `autobridge_notifications`
- **정기 시험**: EventBridge Scheduler → 파이프라인(`entry=regression`) → `autobridge_regression` → D2(정기 시험 결과)

### 환경

| 환경 | 구성 | 주소 |
|---|---|---|
| 로컬 | `scripts/dev.sh`(저장소 컨테이너 + 앱 호스트 실행) + `pnpm dev` | http://localhost:3000 |
| AWS | CDK 스택 12개(Bootstrap · Network · Data · Web · Compute · IoT · Edge · Ops · Backend · AiServices · Pipeline · Agent), 서울 리전 | 배포한 도메인 |

## 문서 규칙

- 동작이 바뀌면 같은 PR에서 해당 부분 문서를 고친다. 계약이 바뀌면 [contracts](contracts/README.md)의 판 이력도 고친다.
- 같은 내용은 한 곳에만 쓰고 링크한다. 엔드포인트 상세는 제공하는 부분의 문서에 둔다.
- 문서는 `~한다`체로 쓴다.
