# ai 구조

실행 단위와 공통 원칙(읽기 · 재시도 · Agent · DynamoDB 쓰기 · 로그 · 보안 · 배포)을 적는다. 기능별 동작은 [features/](README.md#문서-지도)에 있다.

## 1. 실행 단위

| 단위 | 실행 환경 | 하는 일 | 부르는 쪽 |
|---|---|---|---|
| ai-api | ECS Fargate (Service Connect `ai-api:8000`, 0.5 vCPU · 1GB) | 내부 API I1~I8 | backend만 |
| 단계 Lambda 9개 `autobridge-step-<이름>` | Lambda, Step Functions `autobridge-pipeline` | 읽기 → 표준화 → 검사 → 초안 → 시험 → 수리 | Step Functions (로컬은 I7 로컬 실행기) |
| 경보 Lambda `autobridge-alert` | Lambda | 경보 → 알림 · 코드 진단 · 운영 Agent 요청 | IoT 규칙 · SNS(CloudWatch 경보), 로컬은 게이트웨이 |
| 정기 시험 | Lambda (`entry=regression`) | 등록된 프로파일 재시험 → `autobridge_regression` | EventBridge Scheduler → Step Functions |
| 수리 · 운영 Runtime | AgentCore Runtime (arm64) | Agent 1회 실행 | Repair 단계 · 경보 Lambda · ai-api I3 |
| 게이트웨이 | ECS Fargate (`edge-gateway:8090`) | Modbus 폴링 → Telemetry, 명령 실행, `/identify` | IoT Shadow · ai-api I5 · (로컬) backend |
| 가상 미터 | ECS Fargate (`virtual-meter:5020`) | GIMAC1000을 흉내 내는 Modbus 서버 · twin Shadow | 게이트웨이 |

- 단계 · 경보 · 정기 시험은 모두 `steps` 이미지이고 핸들러 이름만 다르다([pipeline.md](pipeline.md)).
- 큰 데이터는 메시지로 넘기지 않고 S3 `jobs/{jobId}/extract.json` · `profile.draft.json`으로만 주고받는다.
- 로컬에서는 AWS 서비스를 이렇게 대신한다: Step Functions → I7 로컬 실행기, AgentCore Runtime → `agent-runtime` 컨테이너의 `/invocations`, IoT Shadow → 게이트웨이 `/local/shadow`, IoT 규칙 → 게이트웨이가 `autobridge_telemetry`에 직접 쓰고 경보 처리를 부름, Code Interpreter → 네트워크 없는 Docker 컨테이너.

## 2. 읽기 · 재시도 원칙

- **쪽 묶음**: 표가 있는 쪽만 4쪽씩 묶고, 다음 묶음은 앞 묶음의 마지막 쪽을 1쪽 겹쳐 시작한다. 겹친 쪽 합치기 · 출력 잘림 나누기 · 틀 검사 재질문 · 쪽 다시 읽기는 [features/reading.md 6-3 · 6-5](features/reading.md#6-5-pdf-ai-읽기--대조-ai-읽기--코드-대조).
- **재시도 위치**: Bedrock Throttling 재시도는 boto3(adaptive) 한 곳에서만 한다. 코드는 같은 호출을 다시 보내지 않는다(틀 검사 실패 재질문만 예외로 1번). Step Functions Retry는 Lambda 서비스 오류에만 1번 쓴다.
- **"확인 필요"** 판정은 코드 규칙으로만 켠다: 두 번 읽기 불일치 · 규칙 검사 위반 · 근거 원문 없음 · 사전 후보 2개 이상 · 가정값. AI가 낸 신뢰도는 쓰지 않는다.

| 클라이언트 | read_timeout | 시도 횟수 (처음 포함) | 쓰는 곳 |
|---|---|---|---|
| `core/bedrock.bedrock_client` | 120초 | 4 | 파이프라인 읽기 · 표준화 · 장치 식별 |
| `core/bedrock.interactive_client` | 15초 | 1 (재시도 없음) | I1 요청 이해 · I3 작업 대화 |
| `agents/model.AGENT_BOTO_CONFIG` | 60초 | 2 | 수리 · 운영 Agent 모델 호출 |
| `runtime/client` (`invoke_agent_runtime`) | 180초 (`RUNTIME_WAIT_S`) | 2 | Repair 단계 · 경보 Lambda · I3 설비 대화 |
| 측정 (`evaluation/onoff`) | 900초 | — | `poe measure --manual` |

## 3. Agent 공통

|  | 수리 Agent | 운영 Agent |
|---|---|---|
| 모델 | `config/models.yaml`의 `agent` | 같음 |
| 상한 (코드가 셈) | 도구 8번 · 120초 · 토큰 4만 · 재시험 1번, 수리 3회 | 도구 10번 · 120초 · 토큰 4만 · `run_analysis` 3번 · 제안 1건 |
| 쓰기 권한 | 프로파일 사본만 (허용 칸 6개) | 없음 — 제어는 `pending` 요청만 만듦 |
| 근거 검사 | 원문 · 위치 · 열쇠말 | 원문 줄 일치 · 숫자는 계산 결과에서만 |
| 문서 | [features/repair-agent.md](features/repair-agent.md) | [features/ops-agent.md](features/ops-agent.md) |

- 매뉴얼 쪽 글자는 `<document>`로 감싸 자료로만 넘기고, 시스템 프롬프트에서 그 안의 지시를 따르지 않게 한다. 지시를 따르더라도 patch · 제안은 코드 검사를 지나야 한다.
- 시간 상한은 훅 검사와 Timer(`agent.cancel()`) 두 겹이다.
- 두 Agent는 같은 Runtime 이미지와 같은 모델 클라이언트(`agents/model.build_model`, Strands `BedrockModel`)를 쓴다.

## 4. DynamoDB 쓰기 규칙

- 칸 이름은 camelCase. 칸 소유(누가 만들고 어느 칸을 쓰는지)는 [dependencies.md](dependencies.md#dynamodb-테이블) 표와 backend 데이터 모델 문서를 따른다.
- 만들기(PutItem)는 소유한 쪽만 `attribute_not_exists` 조건으로 하고, 그 뒤엔 자기 칸만 UpdateItem한다.
- `autobridge_jobs`의 모든 쓰기는 `attribute_exists(jobId)` 조건이라 없는 작업을 만들지 않는다. ai가 쓰는 칸은 `store/dynamodb.AI_JOB_FIELDS`(`step` · `progress` · `tokens` · `costUsd` · `repair` · `conflicts` · `result` · `error` · `draftKey` · `updatedAt` · `elapsedS`)와 `status`뿐이다.
- 작업 상태 변경은 이전 상태 조건(`#status IN (...)`)과 전이표(`store/dynamodb.AI_TRANSITIONS`) 안에서만 한다. 상태를 바꾸지 않는 단계 기록은 `#status <> :failed` 조건으로 쓴다.

  | 이전 | ai가 바꿀 수 있는 다음 상태 |
  |---|---|
  | `queued` | `running` · `failed` |
  | `running` | `repairing` · `review` · `done` · `failed` |
  | `repairing` | `running` · `needs_human` |

  `approved`는 backend가 쓴다. `repairing → failed`는 표에 없다(수리 중 오류는 `needs_human`).
- 합계(토큰 · 비용 · 진행률)는 식 안의 덧셈 · 조건부 UpdateItem이라 동시 호출에도 잃지 않는다. 진행률은 지금보다 클 때만 쓴다.
- `autobridge_job_logs`의 줄 번호(`seq`)는 마지막 줄 + 1을 `attribute_not_exists(seq)`로 쓰고, 겹치면 다음 번호로 다시 쓴다.
- I4(프로파일 확정)는 같은 jobId로 다시 부르면 새 버전을 만들지 않고 첫 결과를 돌려준다.

## 5. 로그 · AI 호출 기록 · 비용

- 모든 진입점(ai-api · 단계 · 경보 Lambda · Runtime · 게이트웨이 · 가상 미터)이 `logs.configure_logging()`으로 JSON 한 줄 로그를 남긴다. 칸: `ts` · `level` · `logger` · `msg` + `extra`로 준 칸. 메시지가 JSON 객체면 그 칸을 최상위로 펼친다. 수준은 `AUTOBRIDGE_LOG_LEVEL`.
- Lambda는 런타임이 단 처리기(요청 ID 포함)를 그대로 두고 수준만 맞춘다. botocore · boto3 · urllib3 · s3transfer · pymodbus · awscrt는 WARNING 이상만.
- Bedrock Converse 호출(`core/bedrock.converse_json`)마다 한 줄:

  | 칸 | 내용 |
  |---|---|
  | 식별 | `step` · `modelId` |
  | 사용량 | `inputTokens` · `outputTokens` · `cacheReadTokens` · `cacheWriteTokens` |
  | 결과 | `latencyMs` · `stopReason` · `schemaOk` · `costUsd` |

- `costUsd`는 `models.yaml`의 `price`로 낸 추정값 = 입력 × 입력 단가 + 출력 × 출력 단가. `price`가 없으면 null.
- 작업 비용: 읽기(쪽 묶음 · Excel 열 의미 · 대조) · 표준 매핑 · 제조사 · 모델 찾기 · 수리 Agent · I3 대화의 토큰과 추정 비용을 `autobridge_jobs.tokens` · `costUsd`에 더한다. 파이프라인 읽기는 `autobridge_job_logs`에도 한 줄 남긴다.
- 측정의 비용 식(캐시 포함, 단가표 `config/pricing.json`):

  비용 = (입력 − 캐시 읽기 − 캐시 쓰기) × 입력 단가 + 캐시 쓰기 × 캐시 쓰기 단가 + 캐시 읽기 × 캐시 읽기 단가 + 출력 × 출력 단가

- AgentCore · Code Interpreter 사용료는 이 기록에 들어가지 않는다.

## 6. 보안

| 항목 | 규칙 |
|---|---|
| 내부 토큰 | ai-api · 게이트웨이는 `/health` 밖 모든 경로에 `X-Internal-Token`(상수 시간 비교). 운영에서 토큰이 없으면 시작하지 않는다 |
| API 문서 | 운영에서는 `/docs` · `/redoc` · `/openapi.json`을 닫는다 (ai-api · 게이트웨이) |
| 로컬 전용 경로 | I7 `/v1/local/pipeline`은 `AUTOBRIDGE_ENV=local`에서만(아니면 404). 게이트웨이 `/local/shadow`는 `AUTOBRIDGE_IOT_MODE=local`에서만 |
| `/identify` | 운영에서는 사설 · 루프백 주소와 `AUTOBRIDGE_IDENTIFY_PORTS`의 포트만 접속한다 |
| 오류 응답 | Problem `detail`에 원문 예외를 싣지 않는다(로그에만). 파이프라인 실패 메시지는 ARN · 계정 번호를 가린 200자 요약 |
| S3 경로 | `docKey` · `jobId` 경로 조각은 `[A-Za-z0-9_-]`만 받아 경로를 벗어나지 못한다 |
| 제어 | 허용 · 차단 규칙은 `control.py` 하나를 게이트웨이 · 운영 Agent · 경보 Lambda가 함께 쓴다. 사람 수정(I4)은 허용 목록 칸만 바꿀 수 있다 |
| 로컬 Code Interpreter | Docker `--network none` · `--read-only` · `--cap-drop ALL` · `--security-opt no-new-privileges` · `--pids-limit 64` · 512MB · 1 CPU · 비 root 사용자, 이미지 digest 고정, 시간 초과 시 `docker kill` |
| 이미지 | 베이스 digest 고정 · 비 root · pip 제거 · trivy 검사 |
| 설정 | 내부 토큰은 `SecretStr` — 설정을 로그에 찍어도 보이지 않는다. 토큰 · 키는 저장소에 넣지 않는다(`.env`는 커밋하지 않음) |

## 7. CI/CD · 배포

저장소 최상위 `.github/workflows/ci.yml`이 바뀐 폴더를 골라 `ai.yml`을 부른다. ai.yml은 check(ruff · pyright · pip-audit · 단위 시험) · integration(실제 가상 미터) · contract · eval job으로 나뉜다. 같은 검사를 로컬에서 하려면 저장소 최상위에서 `scripts/check.sh ai`.

| job | 하는 일 |
|---|---|
| check | `uv sync --frozen` · ruff · `poe audit` · `pytest -m "not contract and not eval"` (커버리지 70%) |
| contract | `poe gen-models` 결과가 커밋과 같은지 · `pytest -m contract` |
| eval | `src/autobridge_ai/(core\|agents)/` · `config/models.yaml` · `data/gold.csv` · `data/baseline.json`이 바뀐 PR만. 정답표가 있으면 Bedrock, 없으면 fixture dry-run으로 채점해 기준선과 비교 ([features/evaluation.md 6절](features/evaluation.md#6-처리-규칙)) |
| image | 이미지 5개 빌드 · trivy (PR에서는 CRITICAL · HIGH면 실패) |

배포(`main`):

1. 지금 배포된 이미지 태그를 기록한다(롤백용).
2. 이미지 5개를 커밋 SHA 태그로 ECR에 푸시한다(이미 있으면 건너뜀).
3. SSM 파라미터 `/autobridge/<이름>/image-tag` 5개에 태그를 쓴다.
4. `cdk deploy AutoBridge-AiServices AutoBridge-Pipeline AutoBridge-Agent --exclusively`.
5. 스모크(`smoke.yml`) — PipelineInput `dryRun=true` 등으로 설정 · 권한 · 테이블 읽기만 확인한다.
6. 배포나 스모크가 실패하면 기록한 태그로 다시 배포하고 버그 이슈를 연다.

- Lambda 별칭(`live`) · Runtime 버전은 CDK가 관리한다.
- 게이트웨이 · 가상 미터 서비스는 옛 작업이 내려간 뒤 새 작업이 뜬다(`minHealthyPercent 0` · `maxHealthyPercent 100`). MQTT client ID(`autobridge-edge` · `autobridge-meter`)가 겹치지 않게 하기 위해서다.
- 의존성: 운영 핵심 의존성은 다음 큰 버전 전까지로 묶는다(`pyproject.toml`). 취약점 감사는 `uv run poe audit`.

## 8. 알려진 한계

- AI 호출 기록에 jobId · attempt · codeVersion이 없다. 이미지 버전은 `/health`(`AUTOBRIDGE_BUILD_SHA`)로만 구분한다.
- 수리 · 운영 Agent의 모델 호출은 호출마다 기록 줄 · 비용을 남기지 않는다. 한 번 실행의 합계(`usage`)만 돌려준다.
- 표준화의 토큰은 작업 `tokens` · `costUsd`에 더하지 않는다.
- 공통 앞부분(표 머리글 · 형식 암호표 · 각주 요약)의 프롬프트 캐시는 쓰지 않는다.
- 스캔 PDF(Textract) · BACnet 객체 목록은 아직 읽지 않는다.
