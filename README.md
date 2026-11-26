# AutoBridge

**제조사 매뉴얼(PDF · Excel)을 AI가 읽어 BMS 설비 연동 설정을 자동으로 만들고, 가상 설비로 검증까지 하는 서비스다.**

건물 자동제어(BMS)에 전력미터 같은 설비를 붙이려면 엔지니어가 수십 쪽짜리 Modbus 레지스터 표를 읽고 포인트 목록 · 주소 · 형식 · 단위 변환을 손으로 옮겨 적어야 한다. 시간이 오래 걸리고 오타 하나가 현장 시운전 실패로 이어진다.
AutoBridge는 매뉴얼을 올리면 표를 읽어 표준 포인트로 맞추고, 연동 프로파일을 만든 뒤 가상 미터에 실제로 접속해 시험한다. 시험이 실패하면 수리 Agent가 매뉴얼 근거를 다시 읽어 고치고, 사람은 근거가 붙은 결과를 검토 · 승인만 한다. 승인된 설비는 게이트웨이가 바로 읽기 시작하고, 운영 Agent가 경보를 진단하고 제어를 제안한다.

## 주요 기능

- **매뉴얼 읽기** — PDF · Excel(xlsx · csv)의 레지스터 표를 읽어 표준 포인트 사전에 매핑하고, 포인트마다 근거 쪽 · 줄을 남긴다.
- **가상 시험과 자동 수리** — 만든 프로파일로 Modbus 가상 미터를 읽어 값을 확인하고, 실패하면 수리 Agent가 최대 3번 고친다.
- **검토 · 승인** — 확인이 필요한 항목만 사람이 근거 그림과 함께 보고, 승인하면 포인트 목록 CSV · BACnet 객체 · 연동 사양서 PDF가 나온다.
- **설비 등록 · 모니터링** — 승인된 설비를 IoT 게이트웨이가 1초마다 읽어 최신 값 · 기록 그래프 · 통신 상태를 보여 준다.
- **경보 진단 · 제어 제안** — 경보가 나면 운영 Agent가 원인을 진단하고, 허용 목록 안의 제어만 제안한다. 실행은 관리자 승인 뒤에만 한다.
- **등록부** — 확정된 프로파일을 판별로 보관하고, 같은 모델의 설비는 다시 읽지 않고 바로 연결한다.

## 구조

```mermaid
flowchart LR
  user([사용자]) --> entry[입구<br/>Caddy · HTTPS]
  entry --> cf[CloudFront]
  cf -->|/| web[(화면<br/>S3)]
  cf -->|/api| alb[ALB] --> backend[backend<br/>Spring Boot · ECS]
  backend -->|내부 API| aiapi[ai-api<br/>FastAPI · ECS]
  backend -->|StartExecution| sfn[Step Functions<br/>연동 파이프라인]
  sfn --> steps[단계 Lambda] --> bedrock[(Bedrock · Textract)]
  steps --> repair[수리 Agent<br/>AgentCore]
  backend --> shadow[IoT Core<br/>Shadow]
  shadow <--> gateway[게이트웨이<br/>ECS] <-->|Modbus| meter[가상 미터<br/>ECS]
  gateway -->|telemetry| iotrule[IoT 규칙] --> ddb[(DynamoDB)]
  iotrule -->|경보| alert[경보 Lambda] --> ops[운영 Agent<br/>AgentCore]
  backend --> ddb
  steps --> ddb
```

자세한 구성 · 호출 방향 · 데이터 흐름은 [docs/README.md](docs/README.md)에 있다.

## 기술 스택

| 부분 | 기술 |
|---|---|
| 화면 (`frontend/`) | React 19 · TypeScript · Vite · TanStack Query · three.js · Vitest · Playwright |
| API 서버 (`backend/`) | Java 21 · Spring Boot · Spring Security(Google OAuth) · AWS SDK v2 · Gradle |
| AI (`ai/`) | Python 3.13 · FastAPI · Strands Agents · Amazon Bedrock · AgentCore · pymodbus · uv |
| 인프라 (`infra/`) | AWS CDK(TypeScript) · ECS Fargate · Lambda · Step Functions · IoT Core · DynamoDB · S3 · CloudFront |
| 계약 (`docs/contracts/`) | OpenAPI 3.0 · JSON Schema — 네 부분이 함께 쓰는 단일 원본 |

## 폴더 구조

```text
.
├─ docs/        기술 문서 — 계약(docs/contracts/) · 부분별 레퍼런스
├─ frontend/    화면
├─ backend/     공개 API (/api/v1)
├─ ai/          ai-api · 파이프라인 단계 · 수리 · 운영 Agent · 게이트웨이 · 가상 미터
├─ infra/       CDK 스택 · 입구(Caddy) · 스모크 · GitHub 설정 스크립트
├─ scripts/     로컬 실행(dev.sh) · 전체 검사(check.sh) · 로컬 시드 · 끝까지 시험
├─ compose.yaml 로컬 저장소(DynamoDB Local · S3 호환) · 앱 컨테이너
└─ .github/     CI · 배포 워크플로 · 이슈 · PR 양식
```

문서: [docs/README.md](docs/README.md) — 계약 · [frontend](docs/frontend/README.md) · [backend](docs/backend/README.md) · [ai](docs/ai/README.md) · [infra](docs/infra/README.md)

## 빠른 시작

로컬에서는 DynamoDB · S3를 컨테이너로 대신하고, AI 단계만 실제 AWS Bedrock을 부른다.

**준비물**: Docker · [uv](https://docs.astral.sh/uv/) · Java 21 · Node 24(`frontend/.nvmrc`) + pnpm(`corepack enable`) · AWS CLI v2 · Bedrock을 부를 수 있는 AWS 계정

**Bedrock 조건** (AI 단계에만 필요하다. 모델 원본은 [`ai/config/models.yaml`](ai/config/models.yaml)):

| 항목 | 값 |
|---|---|
| 리전 | `ap-northeast-2`(서울). `AWS_REGION`으로 바꿀 수 있다 |
| 모델(추론 프로필) | `global.anthropic.claude-haiku-5-5`(표 읽기) · `global.anthropic.claude-sonnet-5-5`(표준화 · 요청 이해 · 수리 · 운영 Agent) |
| 모델 접근 | Bedrock 콘솔 › Model access에서 두 모델(Anthropic Claude Haiku · Sonnet)을 켠다 |
| IAM 권한 | `bedrock:InvokeModel` · `bedrock:InvokeModelWithResponseStream`(Converse API도 이 권한으로 부른다). 대상은 추론 프로필 `inference-profile/*`와 기반 모델 `foundation-model/*` |
| 로컬 자격 증명 | `aws login`, `aws sso login`(`aws configure sso`로 만든 프로필), 또는 `AWS_PROFILE`. DynamoDB · S3는 로컬 저장소를 쓰므로 Bedrock 권한만 있으면 된다 |

자격 증명이 없어도 화면 · backend · 가상 미터 · 게이트웨이는 뜬다. 이때 `scripts/dev.sh`는 데모 설비를 레포의 fixture 프로파일로 만들어 모니터링 · 제어 화면까지 볼 수 있다. 매뉴얼 읽기 · 요청 이해 · 수리 · 운영 Agent처럼 Bedrock을 부르는 단계는 `UPSTREAM_AI_FAILED`로 멈춘다. 운영 권한 전체와 설정은 [docs/ai/configuration.md](docs/ai/configuration.md) · [docs/ai/dependencies.md](docs/ai/dependencies.md)에 있다.

```bash
aws login                                   # 또는 aws sso login / AWS_PROFILE — Bedrock 호출용
scripts/dev.sh                              # 저장소 → Agent Runtime · ai-api · 가상 미터 · 게이트웨이 · backend
(cd frontend && pnpm install && pnpm dev)   # 화면 http://localhost:3000 (/api → :8080)
```

1. http://localhost:3000 을 연다.
2. 로그인 화면의 **개발용 로그인 · 관리자**(또는 일반 멤버)로 들어간다. 개발용 로그인은 backend `local` 프로필에만 있다.
3. 처음 실행하면 데모 설비 2대가 만들어진다. 시험 매뉴얼은 레포에 없으므로(재배포 허락 없음) `AUTOBRIDGE_SAMPLE_MANUALS`에 매뉴얼 목록(manifest.json)이나 폴더를 지정하면 실제 매뉴얼로 연동하고, 없으면 미리 만든 프로파일로 만든다.

| 명령 | 하는 일 |
|---|---|
| `scripts/dev.sh status` | 무엇이 떠 있는지 |
| `scripts/dev.sh stop` | 모두 끄기 |
| `scripts/dev.sh stop && docker compose down -v && rm -rf .local` | 처음부터 다시 |

| 서비스 | 주소 | 로그 |
|---|---|---|
| backend | http://localhost:8080/api | `.local/logs/backend.log` |
| ai-api | http://localhost:8000 | `.local/logs/ai-api.log` |
| Agent Runtime (AgentCore 대신) | http://localhost:8081 | `.local/logs/runtime.log` |
| 게이트웨이 (IoT Core 대신) | http://localhost:8090 | `.local/logs/edge.log` |
| 가상 미터 (Modbus TCP) | 127.0.0.1:5020 | `.local/logs/meter.log` |
| DynamoDB Local · S3 호환 저장소 | :8001 · :9000 | `docker compose logs` |

로컬에서 AWS 서비스를 대신하는 방법:

- Step Functions → ai-api `POST /v1/local/pipeline`이 같은 단계 함수를 차례로 실행
- AgentCore Runtime → 같은 코드를 :8081에서 실행, Code Interpreter → 네트워크 없는 Docker 컨테이너
- IoT Core Shadow · 규칙 → 게이트웨이 `/local/shadow`(`.local/shadows.json`) · telemetry 직접 저장 · 경보 처리 직접 호출
- 모든 설비가 가상 미터 하나를 봄(`AUTOBRIDGE_METER_DEVICES=*`)

모든 앱을 컨테이너로 띄우려면 `(cd backend && ./gradlew bootJar) && docker compose --profile app up -d --build`. 컨테이너는 `~/.aws`를 읽기 전용으로 쓰므로 `aws login` 세션이면 먼저 `eval "$(aws configure export-credentials --format env)"`를 실행한다.

## 시험

```bash
scripts/check.sh                 # 모두 (형식 · 타입 · 단위 · 통합 · 계약 · 합성 · 셸 · 워크플로)
scripts/check.sh backend infra   # 일부만: ai | backend | frontend | infra | repo
```

backend 통합 시험은 Testcontainers를 쓰므로 Docker가 필요하다.

끝까지 시험(로컬 스택이 떠 있어야 함):

```bash
uv run scripts/local_e2e.py                  # API로 업로드 → 연동 → 검토 → 승인 → 설비 등록 (실제 Bedrock)
(cd frontend && pnpm e2e)                    # 화면 · 접근성 시험 (AI 없이 도는 것)
(cd frontend && E2E_BEDROCK=1 pnpm e2e)      # AI 단계까지
```

시험이 만든 설비(이름 `E2E…`)는 `pnpm e2e`가 시작 · 끝에 지운다. 직접 지우려면 `uv run scripts/local_cleanup.py`. `scripts/local_*.py`는 파일 머리의 PEP 723 의존성으로 `uv run`이 필요한 패키지를 준비한다.

## 배포

해커톤 때 쓰던 AWS 자원은 정리했으므로 지금 접속할 수 있는 서비스는 없다. 직접 배포하면 `PUBLIC_URL`(`infra/lib/config/env.ts`, 레포 값은 예시)로 정한 주소에 화면이 생긴다.

- AWS 서울 리전에 CDK로 배포한다. 배포는 GitHub OIDC 역할로만 하고 장기 키를 쓰지 않는다.
- `main`에 합쳐지면 CI가 바뀐 부분만 검사 · 배포하고(infra가 먼저, 앱이 나중), 스모크가 실패하면 직전 버전으로 되돌린다. 레포 변수 `DEPLOY_FREEZE=true`면 자동 배포를 멈춘다.
- 첫 배포 순서와 명령은 [docs/infra/deploy.md](docs/infra/deploy.md), 인프라 구성 · 권한 · 운영은 [docs/infra/](docs/infra/README.md)에 있다.

## 팀

「2026 AWS X PNU AI 마에스트로 해커톤」 1팀이 만들었고, 아마존웹서비스코리아 공공부문으로부터 3등 상을 받았다.

| 역할 | 담당 | 맡은 폴더 |
|---|---|---|
| Design | [RDavid32](https://github.com/RDavid32) | — |
| Frontend | [jy0120hp-del](https://github.com/jy0120hp-del) · [6212-ai](https://github.com/6212-ai) | `frontend/` |
| Backend | [RDavid32](https://github.com/RDavid32) | `backend/` |
| AI | [JWK0395](https://github.com/JWK0395) | `ai/` |
| Infra | [JWK0395](https://github.com/JWK0395) · [RDavid32](https://github.com/RDavid32) | `infra/` |

### 개발 방식

AI 코딩 도구를 적극적으로 쓴 바이브 코딩 프로젝트다. 다만 AI에게 맡긴 것은 코드를 쓰는 일이고, 무엇을 어떤 구조로 만들지와 결과가 맞는지는 사람이 정하고 확인했다.

- **구조 설계** — 네 부분(frontend · backend · ai · infra)의 경계와 부분 사이 계약(`docs/contracts/`)을 먼저 정했다. 표준 포인트 사전, 제어 허용 목록, 승인 흐름 같은 규칙도 사람이 정했고, 구현은 이 틀 안에서만 하게 했다.
- **검증 기준** — 실제 제조사 매뉴얼로 정답표(`ai/tests/eval/gold/`)를 만들어 읽기 정확도를 쟀다. 화면을 직접 눌러 보며 찾은 버그를 고치고, 고친 뒤에는 실제 매뉴얼로 업로드부터 제어까지 다시 돌렸다.
- **자동 검사** — 계약 시험, 구조 시험(ArchUnit), 타입 검사, e2e, 접근성 검사를 CI 필수 체크로 걸었다. AI가 쓴 코드도 사람이 쓴 코드와 똑같이 이 검사를 통과해야 합쳐진다.
- **안전 판단** — 설비 제어는 관리자 승인 뒤에만 실행하고, AI가 확신하지 못한 항목은 근거와 함께 사람이 검토하도록 설계했다.

계약(`docs/contracts/`)은 네 부분이 함께 관리한다. 리뷰 요청 대상은 [CODEOWNERS](.github/CODEOWNERS)에 있다.

## 기여

[CONTRIBUTING.md](CONTRIBUTING.md) — 브랜치 · PR 형식, pre-commit, 계약 변경 절차, 합치기 규칙. 모든 PR은 필수 체크 `ci`를 통과해야 한다.

보안 취약점은 공개 이슈로 올리지 말고 [SECURITY.md](SECURITY.md)의 방법으로 알린다.

## 라이선스

[MIT](LICENSE). 한글 글꼴(Noto Sans KR)은 [SIL Open Font License](backend/src/main/resources/fonts/NotoSansKR/OFL.txt)를 따른다.

---

「2026 AWS X PNU AI 마에스트로 해커톤」 3등 수상작이다 (시상: 아마존웹서비스코리아 공공부문).
