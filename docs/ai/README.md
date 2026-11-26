# ai

AutoBridge의 AI · 현장 쪽을 맡는 Python 패키지 `autobridge_ai`(배포 이름 `autobridge-ai`)의 개발자 문서다. 코드는 저장소의 `ai/` 폴더에 있다.

이 부분이 하는 일은 다섯 가지다.

1. **매뉴얼 읽기** — 전력미터 매뉴얼(PDF · Excel)을 읽어 표준 포인트로 바꾸고, 규칙 검사를 거친 연동 프로파일(ProfileDoc) 초안을 만든다.
2. **가상 시험 · 수리** — 초안을 가상 미터로 시험하고, 실패하면 수리 Agent가 매뉴얼 근거를 다시 읽어 허용된 칸만 고친다.
3. **확정 · 내부 API** — backend가 부르는 내부 API(I1~I8)로 요청 이해 · 받아쓰기 · 대화 · 프로파일 확정 · 장치 인식 · 빠른 시험을 처리한다.
4. **현장 연결** — 게이트웨이가 확정 프로파일대로 미터를 읽어 Telemetry를 보내고, 승인된 명령만 쓴다. 가상 미터가 실제 장비를 대신한다.
5. **운영 진단** — 경보가 켜지거나 엔지니어가 물으면 운영 Agent가 근거 쪽이 붙은 진단을 남기고, 제어는 "승인 대기" 요청만 만든다.

- 언어 · 도구: Python 3.13 · uv · FastAPI · Strands Agents · Bedrock AgentCore · boto3 · pdfplumber · pypdfium2 · openpyxl · pymodbus · awsiotsdk
- 계약(API · 메시지 · 테이블): [../contracts/README.md](../contracts/README.md). 내부 API 원본은 [../contracts/openapi.internal.json](../contracts/openapi.internal.json), 메시지는 [../contracts/messages.schema.json](../contracts/messages.schema.json)

## 문서 지도

| 문서 | 내용 |
|---|---|
| [api.md](api.md) | **제공** — 내부 API I1~I8 · 게이트웨이 HTTP 레퍼런스 (요청 · 응답 · 오류 · 예시) |
| [pipeline.md](pipeline.md) | **제공** — Step Functions 단계 · PipelineInput · StepOutput · 경보 Lambda · Runtime payload |
| [messages.md](messages.md) | **제공** — Telemetry · Shadow(config · command · twin) · ProfileDoc · AI가 쓰는 S3 파일 |
| [configuration.md](configuration.md) | 환경 변수 · `config/models.yaml` · 이미지 5종 |
| [dependencies.md](dependencies.md) | **기대** — backend가 채우는 데이터 · DynamoDB 테이블 · S3 · IoT · Bedrock · IAM 권한 |
| [architecture.md](architecture.md) | 실행 단위 · 읽기 · 재시도 원칙 · Agent 공통 · DynamoDB 쓰기 규칙 · 로그와 비용 · 보안 · CI/CD |
| [testing.md](testing.md) | 시험 종류 · pytest 마커 · fixture · 계약 시험 목록 |
| [evaluation-results.md](evaluation-results.md) | 실제 매뉴얼로 잰 읽기 정확도 |
| [features/reading.md](features/reading.md) | 문서 살피기 · 읽기(PDF · Excel) · 표준화 · 규칙 검사 · 초안 |
| [features/twin-test.md](features/twin-test.md) | 가상 미터 모델 · 시나리오 · 고장 주입 · 시험 · 측정 · 정기 시험 |
| [features/repair-agent.md](features/repair-agent.md) | 수리 Agent — 도구 · 상한 · 근거 검사 |
| [features/ops-agent.md](features/ops-agent.md) | 운영 Agent · 경보 Lambda — 진단 · 제어 제안 · 알림 |
| [features/edge-meter.md](features/edge-meter.md) | 게이트웨이 · 가상 미터 (Modbus · MQTT · Shadow) |
| [features/evaluation.md](features/evaluation.md) | 정답표 · 채점 · 정확도 회귀 |

다른 부분: [backend](../backend/README.md) · [frontend](../frontend/README.md) · [infra](../infra/README.md).

## 구성 요소

| 구성 요소 | 진입점 | 실행 환경 | 이미지 (`ai/docker/<이름>` · ECR 저장소) | 문서 |
|---|---|---|---|---|
| ai-api (내부 API I1~I8) | `python -m autobridge_ai.api.serve` | ECS Fargate · `:8000` (Service Connect `ai-api`) | `api` · `autobridge-ai-api` | [api.md](api.md) |
| 파이프라인 단계 Lambda 9개 | `autobridge_ai.pipeline.handlers.<inspect · parse · standardize · validate · generate · twintest · repair · finish · fail>` | Lambda `autobridge-step-<이름>` (Step Functions `autobridge-pipeline`) | `steps` · `autobridge-steps` | [pipeline.md](pipeline.md) |
| 정기 시험 | 파이프라인 `entry=regression` → `handlers.twintest` (단독 진입점 `handlers.regression`도 있음) | Lambda (`autobridge-step-twintest`) | `steps` | [features/twin-test.md](features/twin-test.md) |
| 경보 Lambda | `autobridge_ai.pipeline.handlers.alert` | Lambda `autobridge-alert` | `steps` | [features/ops-agent.md](features/ops-agent.md) |
| 수리 · 운영 Agent | `python -m autobridge_ai.runtime.app` (`/invocations` · `/ping`) | AgentCore Runtime `autobridge_repair` · `autobridge_ops` · `:8080` · arm64 | `runtime` · `autobridge-agent-runtime` | [features/repair-agent.md](features/repair-agent.md) · [features/ops-agent.md](features/ops-agent.md) |
| 게이트웨이 | `python -m autobridge_ai.edge.main` | ECS Fargate · `:8090` (Service Connect `edge-gateway`) | `edge` · `autobridge-edge` | [features/edge-meter.md](features/edge-meter.md) |
| 가상 미터 | `python -m autobridge_ai.meter.main` | ECS Fargate · Modbus TCP `:5020` (Service Connect `virtual-meter`) | `meter` · `autobridge-meter` | [features/edge-meter.md](features/edge-meter.md) |
| 평가 · 측정 | `uv run poe eval` · `uv run poe measure` · `python -m autobridge_ai.evaluation.manuals` | 개발 PC · CI | — | [features/evaluation.md](features/evaluation.md) |

- 수리 · 운영 Agent는 같은 Runtime 이미지를 쓴다. payload에 `jobId`가 있으면 수리, 없으면 운영이다.
- 단계 · 경보 · 정기 시험 Lambda는 모두 `steps` 이미지이고 CDK가 핸들러 이름만 바꾼다.

## 왜 이렇게 나눴나

- **파이프라인 순서는 Step Functions가 고정하고, Agent는 수리와 운영 진단에만 쓴다**. 읽기 → 표준화 → 검사 → 초안 → 시험의 순서를 코드와 상태 기계가 정하므로 같은 입력이면 같은 경로를 지나고, 단계마다 기록이 남는다. Agent에게 맡기는 것은 "실패 모양을 보고 다음 행동을 고르는" 일뿐이다.
- **API 서버는 backend(Spring Boot · Fargate)이고, AI는 FastAPI · Lambda · AgentCore로 나눈다**. 짧게 답하는 내부 API는 상시 서비스(ai-api), 몇 분 걸리는 문서 처리는 단계 Lambda, 도구를 쓰는 Agent는 AgentCore Runtime으로 실행 특성에 맞춰 둔다.

## 폴더 구조

```text
ai/
├─ config/models.yaml        모델 ID · 최대 출력 · 단가 (이미지에 복사)
├─ config/pricing.json       측정 · 모델 비교의 Bedrock 단가표 (캐시 단가 포함)
├─ data/baseline.json        정확도 기준선 (CI eval job이 비교)
├─ docker/<이름>/Dockerfile   api · steps · edge · meter · runtime
├─ src/autobridge_ai/
│  ├─ settings.py            환경 변수 · config/models.yaml 읽기
│  ├─ logs.py                JSON 한 줄 로그
│  ├─ control.py             제어 허용 · 차단 규칙, Telemetry 칸 (게이트웨이 · 운영 Agent · 경보 Lambda 공유)
│  ├─ contracts/             계약에서 생성한 모델 (poe gen-models, 손으로 고치지 않음)
│  ├─ core/                  문서 살피기 · 읽기(PDF · Excel) · 번호 체계 · 장치 식별 · 표준화 · 규칙 검사 · 초안 · Bedrock 호출
│  ├─ twin/                  가상 미터 모델(GIMAC1000 · 일반) · 시나리오 · 고장 주입 · 어댑터 · 시험 · 정기 시험
│  ├─ agents/                수리 · 운영 Agent · 도구 · 모델 클라이언트 · 로컬 Code Interpreter
│  ├─ api/                   ai-api (main · serve · routers · services · wiring · interpret · chat)
│  ├─ pipeline/              단계 핸들러 · 경보 처리 · 로컬 실행기(I7)
│  ├─ runtime/               AgentCore Runtime 앱 · Runtime 호출 클라이언트
│  ├─ edge/                  게이트웨이 (main · gateway · shadows · publish)
│  ├─ meter/                 가상 미터 서버
│  ├─ store/                 DynamoDB · S3 · 등록부 · 운영 저장소 · 시험 결과 · 알림
│  └─ evaluation/            채점 · 정답표 · 기준선 · dry-run · 측정 · 켬/끔 비교 · 매뉴얼 묶음 측정
└─ tests/                    unit · property · twin · contract · eval · fixtures
```

## 로컬 실행

준비물: Python 3.13(`ai/.python-version`), [uv](https://docs.astral.sh/uv/). Docker는 이미지 빌드와 로컬 Code Interpreter(운영 Agent의 `run_analysis`)에만 필요하다.

```bash
cd ai
uv sync                                        # 실행 + 개발 의존성 (uv.lock 기준)
cp .env.example .env                           # 로컬 값 (AUTOBRIDGE_ENV=local)
uv run pytest -m "not contract and not eval"   # AWS 없이 (moto · 가짜 Bedrock)
uv run poe api                                 # ai-api http://localhost:8000 (--reload)
```

- 설정 기본값은 운영(`AUTOBRIDGE_ENV=aws`)이다. 로컬은 `.env` 또는 compose가 `local`을 넣는다. `local`이 아니면 내부 토큰 없이 ai-api · 게이트웨이가 시작하지 않는다.
- `.env.example`의 주소는 저장소 최상위 `compose.yaml`의 컨테이너 이름 기준이다. 호스트에서 직접 띄우면 DynamoDB `http://localhost:8001`, S3 `http://localhost:9000`, 나머지는 `localhost`로 바꾼다(저장소 최상위 `scripts/dev.sh`가 이 값을 넣는다).
- 저장소 최상위 `docker compose up -d`는 저장소(DynamoDB Local · S3 호환)와 시드만 띄운다. `docker compose --profile app up -d --build`면 앱까지 컨테이너로 띄우고, ai 쪽 컨테이너는 `ai-api` · `agent-runtime` · `virtual-meter` · `edge-gateway`다.
- Bedrock을 실제로 부르는 일(`pytest -m eval`, Bedrock 모드 `poe eval`, `poe measure --manual`, 파이프라인 읽기 · 표준화)은 AWS 자격 증명이 필요하다. 로컬 저장소(DynamoDB Local · S3 호환)는 주소가 설정돼 있으면 가짜 키로 붙으므로, 실제 자격 증명은 Bedrock · AgentCore 호출에만 쓰인다.
- 게이트웨이 · 가상 미터를 `AUTOBRIDGE_IOT_MODE=aws`로 로컬에서 띄울 때 `aws login` 세션은 awscrt가 읽지 못한다. `eval "$(aws configure export-credentials --format env)"`로 넘긴다.

## 명령

`ai/` 폴더에서 실행한다. poe 작업은 `pyproject.toml`의 `[tool.poe.tasks]`에 있다.

| 명령 | 하는 일 |
|---|---|
| `uv sync` | 의존성 설치 (`uv.lock` 기준, dev 그룹 포함) |
| `uv run ruff check . && uv run ruff format --check .` | 린트 · 형식 검사 (줄 길이 100) |
| `uv run pyright` | 타입 검사 (standard) |
| `uv run pytest -m "not contract and not eval and not integration" --cov=autobridge_ai` | 단위 · 속성 시험 (소켓 없음). 커버리지가 `fail_under`(85%) 미만이면 실패 |
| `uv run pytest -m "integration and not contract and not eval"` | 통합 시험 — 실제 Modbus TCP 가상 미터 · 게이트웨이 |
| `uv run pytest -m contract` | 계약 시험. 계약 폴더는 `CONTRACTS_DIR`(기본 `../docs/contracts`) |
| `uv run pytest -m eval` | 실제 Bedrock 시험 (자격 증명 필요, 일부는 `AUTOBRIDGE_GIMAC_PDF` · `AUTOBRIDGE_SAMPLE_MANUALS` 필요) |
| `uv run poe gen-models` | 계약 → `src/autobridge_ai/contracts/{internal,message}_models.py` 생성. 결과를 커밋한다 |
| `uv run poe api` | ai-api 개발 서버 (`:8000`, `--reload`) |
| `uv run poe eval --gold <정답표> --split dev --baseline data/baseline.json` | 정확도 채점 · 기준선 비교. 옵션은 [features/evaluation.md 4절](features/evaluation.md#4-모듈--주요-파일--실행-환경) |
| `uv run poe measure [--write]` | 측정 → TestSummary(D1) JSON. `--write`면 `autobridge_tests`에 씀 |
| `uv run poe audit` | 의존성 취약점 감사 (`uv.lock` 전체를 pip-audit로) |
| `uv run python -m autobridge_ai.evaluation.manuals --id <id,…>` | 실제 매뉴얼 묶음을 서버 없이 끝까지 처리하고 채점 |
| `scripts/check.sh ai` (저장소 최상위에서) | CI와 같은 검사 묶음 (린트 · 타입 · 단위 · 통합 · 생성 모델 차이 · 계약 시험) |
| `docker build -f docker/<이름>/Dockerfile --build-arg BUILD_SHA=$(git rev-parse HEAD) .` | 이미지 빌드. `runtime`은 `docker buildx build --platform linux/arm64` |

시험 구성 · 마커 · fixture는 [testing.md](testing.md).
