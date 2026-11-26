# 설정 · 모델 · 이미지

## 환경 변수

`Settings`([`settings.py`](../../ai/src/autobridge_ai/settings.py), pydantic-settings)가 읽는다. 접두사는 `AUTOBRIDGE_`, 빈 값은 설정하지 않은 것으로 본다. 로컬은 `ai/.env`도 읽는다(`.env.example`을 복사해 쓴다). 모델 ID는 환경 변수가 아니라 [`config/models.yaml`](#configmodelsyaml)에서 바꾼다.

| 이름 | 기본값 | 쓰는 곳 | 설명 |
|---|---|---|---|
| `AUTOBRIDGE_ENV` | `aws` | 모두 | `local` · `aws`. 비면 운영으로 본다 — 토큰 필수 · 로컬 전용 경로 닫힘 |
| `AUTOBRIDGE_LOG_LEVEL` | `INFO` | 모두 | `DEBUG` · `INFO` · `WARNING` · `ERROR` |
| `AWS_REGION` | `ap-northeast-2` | 모두 | AWS 리전 |
| `AUTOBRIDGE_BUCKET` | `autobridge-local` | api · steps · runtime · edge | 데이터 버킷 |
| `AUTOBRIDGE_TABLE_PREFIX` | `autobridge_` | 모두 | DynamoDB 테이블 접두사 (`jobs` → `autobridge_jobs`) |
| `AUTOBRIDGE_DYNAMODB_ENDPOINT` | — | 로컬만 | DynamoDB Local 주소. 있으면 저장소 클라이언트에만 가짜 키를 준다 |
| `AUTOBRIDGE_S3_ENDPOINT` | — | 로컬만 | S3 호환 저장소 주소. 같음 |
| `AUTOBRIDGE_INTERNAL_TOKEN` | — | api · edge · meter | `X-Internal-Token` 값. 운영에서는 필수(없으면 ai-api · 게이트웨이가 시작하지 않음). 운영 값은 Secrets Manager에서 주입. `SecretStr`이라 설정을 로그에 찍어도 보이지 않는다 |
| `AUTOBRIDGE_IOT_MODE` | `local` | edge · meter | `local`(게이트웨이 `/local/shadow` · 테이블 직접 쓰기) · `aws`(IoT Core) |
| `AUTOBRIDGE_IOT_ENDPOINT` | — | edge · meter | IoT Core 데이터 끝점 (`aws` 모드) |
| `AUTOBRIDGE_EDGE_URL` | `http://edge-gateway:8090` | api · meter | 게이트웨이 주소 (I5 `/identify`, 로컬 twin Shadow) |
| `AUTOBRIDGE_SITE` | `main` | 모두 | 사이트 키 |
| `AUTOBRIDGE_REPAIR_RUNTIME_ARN` | — | steps | 수리 Runtime. `http(s)://…`면 로컬 `/invocations`, 아니면 Runtime ARN |
| `AUTOBRIDGE_OPS_RUNTIME_ARN` | — | api · steps(alert) | 운영 Runtime. 같은 규칙. 없으면 I3 설비 대화는 501 |
| `AUTOBRIDGE_METER_PORT` | `5020` | meter | 가상 미터가 여는 Modbus 포트. 게이트웨이는 이 값을 읽지 않고 config Shadow의 `connection`(host · port)으로 미터에 붙는다 |
| `AUTOBRIDGE_METER_DEVICES` | 빈 값 | meter | `aws` 모드에서 가상 미터가 따라갈 twin Shadow의 deviceId(쉼표). `*`(사이트의 모든 설비, 30초마다 다시 읽음)는 `AUTOBRIDGE_ENV=local`에서만 — 운영에서 쓰면 설정 오류 |
| `AUTOBRIDGE_LOCAL_SHADOW_FILE` | — | edge | 로컬만. Shadow 사본을 남길 JSON 파일. 같은 폴더에 명령 실행 기록 `commands.json`도 남긴다. 없으면 메모리 |
| `AUTOBRIDGE_IDENTIFY_PORTS` | `502,5020` | edge | 운영에서 `/identify`가 접속할 수 있는 포트. 주소는 사설 · 루프백만 |

`Settings` 밖에서 직접 읽는 값:

| 이름 | 기본값 | 쓰는 곳 | 설명 |
|---|---|---|---|
| `AUTOBRIDGE_BUILD_SHA` | — | 모두 | 이미지 빌드 `ARG BUILD_SHA`가 넣는다. `/health` version에 `+<sha 12자>` |
| `AUTOBRIDGE_API_HOST` | `0.0.0.0` | api | `api.serve`가 붙는 주소 |
| `CONTRACTS_DIR` | `../docs/contracts` | 시험 · `poe gen-models` | 계약 폴더 (`ai/` 기준 상대 경로 가능) |
| `AUTOBRIDGE_GIMAC_PDF` | — | 시험 | GIMAC1000 매뉴얼 PDF 경로. 있을 때만 실제 PDF 시험이 돈다 |
| `AUTOBRIDGE_SAMPLE_MANUALS` | — | 시험 · `evaluation.manuals` | 실제 매뉴얼 목록(manifest) 경로 |

### 실행 단위별로 넣는 값

로컬은 `.env.example` · 저장소 최상위 `compose.yaml`, 운영은 infra(CDK)가 넣는다.

| 실행 단위 | 운영에서 넣는 값 |
|---|---|
| ai-api | `AUTOBRIDGE_BUCKET` · `AUTOBRIDGE_TABLE_PREFIX` · `AUTOBRIDGE_IOT_MODE=aws` · `AUTOBRIDGE_IOT_ENDPOINT` · `AUTOBRIDGE_EDGE_URL` · `AUTOBRIDGE_REPAIR_RUNTIME_ARN` · `AUTOBRIDGE_OPS_RUNTIME_ARN` · `AUTOBRIDGE_INTERNAL_TOKEN`(Secrets Manager) |
| 게이트웨이 | 위 공통 값 + `AUTOBRIDGE_INTERNAL_TOKEN` |
| 가상 미터 | 위 공통 값 + `AUTOBRIDGE_METER_PORT` · `AUTOBRIDGE_METER_DEVICES`(SSM 파라미터) |
| 단계 · 경보 Lambda | `AUTOBRIDGE_ENV=aws` · `AUTOBRIDGE_BUCKET` · `AUTOBRIDGE_TABLE_PREFIX` · `AUTOBRIDGE_SITE` · `AUTOBRIDGE_REPAIR_RUNTIME_ARN` · `AUTOBRIDGE_OPS_RUNTIME_ARN` |
| Agent Runtime | `AUTOBRIDGE_ENV=aws` · `AUTOBRIDGE_BUCKET` · `AUTOBRIDGE_TABLE_PREFIX` · `AUTOBRIDGE_SITE` |

## `config/models.yaml`

모델 ID · 추론 설정의 원본이다. 코드는 `settings.get_models()`로 이 파일만 읽고, 환경 변수로 모델을 바꾸지 않는다. 이 파일을 바꾸는 PR은 CI 정확도 회귀 job이 채점한다([features/evaluation.md 6절](features/evaluation.md#6-처리-규칙)).

| 역할 | 쓰는 곳 | 모델 (현재) | `max_tokens` |
|---|---|---|---|
| `reading` | 쪽 묶음 읽기 · Excel 열 의미 | `global.anthropic.claude-haiku-5-5` (생각 끔 `thinking: disabled`) | 16384 |
| `interpret` | 표준화 · 요청 이해(I1) · 작업 대화(I3) · 장치 식별 | `global.anthropic.claude-sonnet-5-5` | 4096 |
| `agent` | 수리 · 운영 Agent | `global.anthropic.claude-sonnet-5-5` | 4096 |

| 칸 | 필수 | 설명 |
|---|---|---|
| `model_id` | 예 | Bedrock 모델 · 추론 프로필 ID |
| `max_tokens` | 예 | Converse `inferenceConfig.maxTokens` |
| `temperature` | 아니요 | 없으면 inferenceConfig에 넣지 않는다 (이 모델들은 기본값이 아닌 temperature를 거절) |
| `thinking` | 아니요 | `adaptive` · `disabled` → Converse `additionalModelRequestFields`. 없으면 모델 기본 |
| `price` | 아니요 | `{input, output}` USD / 100만 토큰. 호출 기록의 비용 추정에만 쓴다. 원본은 `config/pricing.json` |

- 모르는 칸은 거절한다(`extra="forbid"`).
- 파일 위치: 개발은 `ai/config/`, 이미지는 작업 폴더(`/app` · Lambda `/var/task`)의 `config/`.
- 프롬프트는 각 모듈 안의 코드 상수(`SYSTEM` · `SYSTEM_PROMPT` 등)이고 git으로 관리한다.

## 이미지

`ai/docker/<이름>/Dockerfile` 다섯 개. 빌드 맥락은 `ai/`다.

| 이미지 | ECR 저장소 | 플랫폼 | 베이스 | 포트 · 상태 검사 | CMD |
|---|---|---|---|---|---|
| `api` | `autobridge-ai-api` | linux/amd64 | python:3.13-slim-bookworm | `:8000` · HEALTHCHECK `/health` | `python -m autobridge_ai.api.serve` (종료 신호 뒤 20초까지 기다림) |
| `steps` | `autobridge-steps` | linux/amd64 | public.ecr.aws/lambda/python:3.13 | — | `autobridge_ai.pipeline.handlers.inspect` (Lambda마다 CDK가 핸들러를 바꿈) |
| `edge` | `autobridge-edge` | linux/amd64 | python:3.13-slim-bookworm | `:8090` · HEALTHCHECK `/health` | `python -m autobridge_ai.edge.main` |
| `meter` | `autobridge-meter` | linux/amd64 | python:3.13-slim-bookworm | `:5020` · HEALTHCHECK TCP 접속 | `python -m autobridge_ai.meter.main` |
| `runtime` | `autobridge-agent-runtime` | linux/arm64 | python:3.13-slim-bookworm | `:8080` (`/ping`) | `python -m autobridge_ai.runtime.app` |

- 베이스 이미지와 uv는 digest로 고정한다. `ARG BUILD_SHA`를 `AUTOBRIDGE_BUILD_SHA`로 넘긴다. 태그는 커밋 SHA다.
- `src/` · `config/` · `pyproject.toml` · `uv.lock` · `README.md`(패키지 메타데이터)만 복사한다. `tests/` · `data/`는 `.dockerignore`가 뺀다.
- slim 이미지 4개는 `uv sync --frozen --no-dev` 결과(`.venv`)만 옮기고, pip를 지운 뒤 비 root(uid 10001)로 돈다. `edge`는 로컬 Shadow 파일용 `/data`를 만든다.
- `steps`는 `dnf upgrade`로 베이스 이후의 OS 보안 패치를 더하고 `nobody`로 돈다.
- `runtime`은 `DOCKER_CONTAINER=1`로 `BedrockAgentCoreApp`이 `0.0.0.0:8080`에 붙게 한다.

```bash
cd ai
docker build -f docker/api/Dockerfile --build-arg BUILD_SHA=$(git rev-parse HEAD) -t autobridge-ai-api .
docker buildx build --platform linux/arm64 -f docker/runtime/Dockerfile -t autobridge-agent-runtime .
```
