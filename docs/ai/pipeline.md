# 파이프라인 · 경보 Lambda · Runtime 호출

ai가 비동기로 제공하는 실행 단위의 입출력을 적는다: Step Functions `autobridge-pipeline`의 단계 Lambda, 경보 Lambda `autobridge-alert`, AgentCore Runtime(수리 · 운영 Agent) 호출.

- 메시지 원본: [../contracts/messages.schema.json](../contracts/messages.schema.json)의 `PipelineInput` · `StepOutput`, 예시는 [../contracts/examples.json](../contracts/examples.json)의 `messages`.
- 상태 기계 · Lambda · 권한은 infra(CDK)가 만든다. 단계 안 처리 규칙은 [features/reading.md](features/reading.md) · [features/twin-test.md](features/twin-test.md) · [features/repair-agent.md](features/repair-agent.md).
- 코드: [`pipeline/handlers.py`](../../ai/src/autobridge_ai/pipeline/handlers.py)(Lambda 진입점 이름만 다시 내보냄) · [`pipeline/steps/`](../../ai/src/autobridge_ai/pipeline/steps/)(단계마다 모듈 하나) · 공용 [`common.py`](../../ai/src/autobridge_ai/pipeline/common.py)(Event · step · 작업 기록 · extract.json) · [`limits.py`](../../ai/src/autobridge_ai/pipeline/limits.py)(한도) · [`claims.py`](../../ai/src/autobridge_ai/pipeline/claims.py)(묶음 점유) · [`metering.py`](../../ai/src/autobridge_ai/pipeline/metering.py)(토큰 계량 · 상한) · [`draft.py`](../../ai/src/autobridge_ai/pipeline/draft.py)(초안 만들기) · [`pipeline/local_runner.py`](../../ai/src/autobridge_ai/pipeline/local_runner.py) · [`pipeline/alert.py`](../../ai/src/autobridge_ai/pipeline/alert.py) · [`runtime/`](../../ai/src/autobridge_ai/runtime/)

## 상태 기계

```text
Entry ─ entry=regression ─▶ Regression(twintest Lambda) ─▶ 끝
      ─ entry=twin_test ──▶ TwinTest ┐
      └ 그 밖(full) ─▶ Inspect ─▶ ParsePages(Map ×4) ─▶ Standardize ─▶ Validate ─▶ Generate ─▶ TwinTest
                                                                         ▲                         │
                                                                         └──────── Repair ◀── Choice
                                       Choice: passed → Finish / attempt < 3 이고 시작 45분 안 → Repair / 그 밖 → NeedsHuman(finish)
      어느 단계든 오류 → Catch → Fail
```

| 상태 | Lambda (핸들러) | 하는 일 | `autobridge_jobs`에 쓰는 칸 |
|---|---|---|---|
| Inspect | `autobridge-step-inspect` (`inspect`) | 문서 종류 · 쪽 묶음 판별, PDF면 쪽 그림 · 글자를 S3 `pages/`에, Excel이면 시트 글자를 `pages/{docKey}/p{시트}.txt`에 | `queued → running`, `step`, `progress {done: 0, total: 쪽 묶음 수}`, `tokens {0, 0}`, `costUsd 0` |
| ParsePages (Map, 최대 4 동시) | `autobridge-step-parse` (`parse`) | 호출마다 아직 아무도 읽지 않는 쪽 묶음을 하나씩 가져가 읽기(Haiku). 모두 모이면 한 호출만 대조 | `progress`(커질 때만), `tokens` · `costUsd`(식 안 덧셈), `autobridge_job_logs` 한 줄씩 |
| Standardize | `autobridge-step-standardize` (`standardize`) | 남은 묶음 이어 읽기 → 표준 사전 매핑(Sonnet) → `autobridge_job_points` 만들기. 제조사 · 모델이 작업에 없으면 매뉴얼에서 찾음 | `step` |
| Validate | `autobridge-step-validate` (`validate`) | 규칙 검사(코드). 걸린 포인트는 `confidence=review` | `conflicts`(문서 모순 `{text, pages}`) |
| Generate | `autobridge-step-generate` (`generate`) | 프로파일 초안 · 읽기 묶음 → S3 `jobs/{jobId}/profile.draft.json` | `draftKey` |
| TwinTest | `autobridge-step-twintest` (`twintest`) | 가상 미터 시험. 고장 시험이면 첫 시험 때 초안 사본에 고장을 넣음 | `result`(시험 요약), 통과 + `repairing`이면 `→ running` |
| Repair | `autobridge-step-repair` (`repair`) | 수리 Agent 1회(AgentCore) → 고친 초안 · `job_points` | `running → repairing`, `repair {attempt, max: 3, state, history}`, `tokens` · `costUsd` |
| Finish · NeedsHuman | `autobridge-step-finish` (`finish`) | 통과면 연동 작업 → `review`, 고장 시험 → `done`. 아니면 → `needs_human` | `status`, `repair.state`(`passed` · `gave_up`) |
| Fail (Catch 전체) | `autobridge-step-fail` (`fail`) | 오류 기록 | `queued · running → failed` + `error {code, message}`. 수리 중이면 `repairing → needs_human` |

- 모든 단계 기록에 `updatedAt`(마지막 단계 기록 시각) · `elapsedS`(작업 `createdAt`부터)를 함께 쓴다.
- 큰 데이터는 메시지로 넘기지 않는다. 단계끼리는 S3 `jobs/{jobId}/extract.json` · `profile.draft.json`으로만 주고받는다.
- `autobridge_jobs` 쓰기 규칙(칸 · 전이표 · 조건)은 [architecture.md 4절](architecture.md#4-dynamodb-쓰기-규칙).

| 한도 (infra CDK 값) | 값 |
|---|---|
| 단계 Lambda 제한 시간 | 600초, parse · standardize는 900초 |
| 단계 Lambda 메모리 | 1024MB, parse는 2048MB |
| 수리 시작 한도 | 실행 시작 뒤 45분이 지나면 Repair를 더 시작하지 않고 NeedsHuman |
| 실행 제한 | 2시간 |
| 재시도 | Step Functions는 단계 Lambda의 서비스 오류에만 1번. Fail 단계만 실패 기록이 빠지지 않게 모든 오류(`States.ALL`)에 2번(5초 간격, 2배씩). Bedrock Throttling은 ai 코드(boto3 adaptive) 한 곳에서만 |
| 문서 크기 | 400쪽 · 80MB까지 (`MAX_PAGES` · `MAX_SOURCE_BYTES`) |
| 작업 토큰 상한 | Bedrock 호출(읽기 · 대조 · 표준 매핑 · 제조사 찾기)에 쓴 입력 + 출력 500만(`JOB_TOKEN_LIMIT`)을 넘으면 다음 호출을 시작하지 않고 실패 |

## PipelineInput

상태 기계 입력이자 각 단계 Lambda가 받는 칸이다. Step Functions는 단계 출력(StepOutput)을 입력에 덮어(JSONata `$merge`) 다음 단계에 넘긴다.

| 칸 | 형식 | 설명 |
|---|---|---|
| `jobId` | string | 작업 ID (`autobridge_jobs` PK). 정기 시험은 작업이 없다 |
| `entry` | string | `full`(연동 — 매뉴얼부터) · `twin_test`(고장 시험 — 초안 시험부터) · `regression`(정기 시험) |
| `fault` | object · null | 고장 시험이면 FaultRequest `{type, …}`. `type`: `word_swap` · `address_shift` · `scale` · `giga_missing` · `type_mismatch`. 글자나 `type` 없는 객체는 `ValueError` |
| `deviceId` | string · null | 고장 시험 대상 설비 |
| `dryRun` | boolean (선택) | `true`면 모든 단계가 설정 · `config/models.yaml` · `autobridge_jobs` GetItem · 버킷 HeadBucket만 하고 `passed=true`를 돌려준다. Bedrock · Textract · AgentCore를 부르지 않고 아무것도 쓰지 않는다(배포 뒤 스모크용) |

```json
{"jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K", "entry": "full", "fault": null, "deviceId": null}
```

## StepOutput

모든 단계의 출력은 StepOutput 칸뿐이다.

| 칸 | 형식 | 설명 |
|---|---|---|
| `jobId` | string | 받은 값 그대로 |
| `ok` | boolean | 단계 성공. Fail은 `false` |
| `passed` | boolean | TwinTest가 정한다(시험 통과). parse는 "대조까지 끝났는지"를 쓰고, 그 밖의 단계는 받은 값을 그대로 넘긴다 |
| `attempt` | int | 수리 횟수. Repair가 1 올린다 |

```json
{"jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K", "ok": true, "passed": false, "attempt": 1}
```

## Fail 입력

Catch 오류를 계약 메시지와 나눠 받는다. 상태 기계는 Catch 결과를 `$.error`에 두고, Fail Payload를 아래처럼 나눈다. 로컬 실행기도 같은 모양으로 부른다.

```json
{
  "message": {"jobId": "job_…", "entry": "full", "fault": null, "deviceId": null, "ok": true, "passed": false, "attempt": 0},
  "error": {"Error": "UnreadableDocumentError", "Cause": "{\"errorType\": \"…\", \"errorMessage\": \"…\", \"stackTrace\": […]}"}
}
```

- `error.code` = `Error`(100자까지), `error.message` = `Cause`의 `errorType: errorMessage`를 200자로 줄이고 ARN · 12자리 계정 번호를 가린 요약. 원문은 로그에만 남긴다.
- 작업이 없으면(정기 시험 포함) 아무것도 쓰지 않고 `ok=false`를 돌려준다.
- 읽을 수 없는 문서(스캔 PDF · BACnet 목록만 · 레지스터 표 없음 · 표준 측정값을 하나도 못 찾음)는 `UnreadableDocumentError`와 사용자 안내 글(어떤 문서를 올려야 하는지)로 끝난다.

## 정기 시험 (`entry=regression`)

EventBridge Scheduler `autobridge-regression`(하루 한 번)이 `{"jobId": "regression-<실행 ID>", "entry": "regression", "fault": null, "deviceId": null}`로 상태 기계를 시작하면 Regression 상태가 twintest Lambda를 같은 입력으로 부르고 바로 끝난다. 작업이 없으므로 Finish · Fail을 거치지 않고, 실패하면 실행 실패로 남는다.

- 등록부의 프로파일마다 최신 버전을 시나리오 6종 · 고장 5종으로 시험하고 `autobridge_regression`에 RegressionRun 한 줄을 쓴다([features/twin-test.md 3-4](features/twin-test.md#3-4-정기-시험-핸들러-twinregressionpy) · [6-6](features/twin-test.md#6-6-정기-시험--일반-가상-미터-twinregressionpy--twingenericpy)).
- 입력에 `site`가 없으면 `AUTOBRIDGE_SITE`. Lambda 남은 시간이 60초(`REGRESSION_MARGIN_S`)보다 적으면 다음 프로파일을 시작하지 않는다.
- 같은 이미지에 단독 진입점 `autobridge_ai.pipeline.handlers.regression`도 있다(입력 모양 같음).

## 로컬 실행기 (I7)

`AUTOBRIDGE_ENV=local`에서 backend는 Step Functions 대신 ai-api `POST /v1/local/pipeline`을 부른다([api.md I7](api.md#i7-post-v1localpipeline--로컬-파이프라인)). `local_runner.run_pipeline`은 같은 핸들러를 같은 순서로 부른다.

- `full`: inspect → parse(묶음 수만큼 동시, 최대 4) → standardize → validate → generate → twintest
- `twin_test`: twintest부터
- 그 뒤: passed면 finish, `attempt < 3`이면 repair → validate → generate → twintest, 아니면 finish(needs_human). 어느 단계든 예외면 `fail({message, error})`.
- `regression`은 받지 않는다. 45분 수리 한도는 상태 기계에만 있다.

## 경보 Lambda `autobridge-alert`

핸들러 `autobridge_ai.pipeline.handlers.alert`(→ `pipeline/alert.handler`). 비동기 호출만 받는다. 동작은 [features/ops-agent.md 2절](features/ops-agent.md#2-흐름).

| 입력 | 보내는 쪽 | 처리 |
|---|---|---|
| Telemetry 그대로 | IoT 규칙 `autobridge_alarm_rule`(`alarms.pf · freq · thd` 중 하나가 true이거나 `status = out_of_range`), 로컬은 게이트웨이 | 스키마 검사. 켜진 경보가 없고 `status=ok`면 아무것도 하지 않음 |
| `{"Records": [{"Sns": {"Message": "<CloudWatch 경보 JSON>"}}]}` | SNS `autobridge-alerts` | `NewStateValue`가 ALARM이 아니면 무시. 경보 차원에 `deviceId`가 있고 지표 이름이 `pf` · `freq` · `freqHz` · `thd`면 그 설비 경보, 아니면 운영 알림 1건 |
| 그 밖 (Budgets 글 알림 등) | SNS | 경고 로그만 남기고 성공 |

| 결과 | 어디에 |
|---|---|
| 경보 알림 1건 (10분 칸마다 1번) | `autobridge_notifications` (`type=alarm`) |
| 코드 진단 (근거가 있을 때) | `autobridge_diagnoses` |
| 운영 Agent 진단 요청 (경보당 최대 3번) | 운영 Runtime → `autobridge_diagnoses` |
| 처리 기록 | `autobridge_traces` (`jobId` = 알림 id) |

- 제한 시간 240초를 전제로 한다. Runtime 응답을 min(180초, 남은 시간 − 20초)까지 기다린다.
- Agent 요청이 실패하거나 진단 없이 끝나면 `AgentRetryError`로 Lambda를 실패시켜 비동기 재시도(2번)를 받는다. 세 번 모두 실패한 이벤트는 infra가 만든 실패 큐에 남는다.

## Runtime 호출

`runtime/client.invoke_runtime(target, payload)`가 두 Agent 호출을 맡는다.

| `target` | 호출 |
|---|---|
| `http://…` · `https://…` | 로컬 Runtime 컨테이너의 `POST {target}/invocations` |
| 그 밖 (Runtime ARN) | `bedrock-agentcore` `invoke_agent_runtime` (runtimeSessionId `autobridge-{uuid}`), read_timeout 180초(`RUNTIME_WAIT_S`) · 시도 2번 |

Runtime 앱(`runtime/app.py`, `/invocations` · `/ping`, `:8080`)은 payload에 `jobId`가 있으면 수리, 없으면 운영 Agent로 보낸다. 두 payload는 ai 안에서만 쓰는 모양이라 계약 파일에 없다.

### 수리 1회 (Repair Lambda → `AUTOBRIDGE_REPAIR_RUNTIME_ARN`)

요청 (`RepairRequest`, 모르는 칸은 거절):

| 칸 | 형식 | 설명 |
|---|---|---|
| `jobId` | string | 작업 |
| `attempt` | int 1~3 | 이번 수리 횟수 |
| `docKey` | string · null | 근거 쪽 글자 `pages/{docKey}/p{n}.txt`. 작업 `doc.docKey`, 없으면(고장 시험) 설비 프로파일을 만든 연동 작업의 매뉴얼, 그것도 없으면 null |
| `profile` | ProfileDoc | 고칠 초안 |
| `history` | `[{pointId, field, before, after}]` | 앞 시도의 patch (`job.repair.history`) |

응답:

| 칸 | 설명 |
|---|---|
| `jobId` · `attempt` | 받은 값 |
| `passed` | 재시험 통과 |
| `stop` | `done` · `no_fault` · `limit_tools` · `limit_time` · `limit_tokens` · `error` |
| `failure` · `patch` · `evidence` · `retest` | 첫 시험의 실패 정보 · 계약 Trace의 Patch · EvidenceRef · Retest 모양 (없으면 null) |
| `changes` | 포인트별 바뀐 값 `[{pointId, field, before, after}]` — Lambda가 `repair.history`에 더함 |
| `profile` | 고친 프로파일 — Lambda가 `draftKey`에 씀 |
| `usage` | 모델 토큰 `{input, output}` — Lambda가 작업 `tokens` · `costUsd`에 더함 |

`autobridge_traces`(도구 호출마다 Span 한 줄)는 Runtime 안의 훅이 쓴다. Lambda는 쓰지 않는다.

### 운영 Agent 1회 (ai-api I3 · 경보 Lambda → `AUTOBRIDGE_OPS_RUNTIME_ARN`)

| 요청 칸 | 설명 |
|---|---|
| `deviceId` | 설비 (`autobridge_devices`에 있어야 함) |
| `prompt` | 질문 또는 켠 경보 설명 |
| `docKey` (선택) | 근거 쪽 글자. 없으면 설비 프로파일을 만든 연동 작업의 매뉴얼 |
| `alert` (선택) | 경보 Lambda가 부를 때 `{notificationId, attempt}` |

| 응답 칸 | 설명 |
|---|---|
| `diagnosis` | 저장한 Diagnosis 또는 null |
| `requestId` | 만든 제어 요청 ID(`cr_…`) 또는 null |
| `stop` | `done` · `no_report` · `limit_tools` · `limit_time` · `limit_tokens` |
| `usage` | 모델 토큰 `{input, output}` |
