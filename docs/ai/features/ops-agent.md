# 운영 Agent — 진단 · 제어 제안 · 경보 처리

- 관련 문서: [backend](../../backend/README.md) (제어 승인 · 제어 요청 상태) · Runtime payload [pipeline.md](../pipeline.md#운영-agent-1회-ai-api-i3--경보-lambda--autobridge_ops_runtime_arn) · 경보 Lambda 입력 [pipeline.md](../pipeline.md#경보-lambda-autobridge-alert)
- 한 줄 요약: 경보가 켜지거나 엔지니어가 물으면 최근 값을 보고 근거 쪽이 붙은 진단을 남긴다. 제어는 "승인 대기" 요청만 만든다.
- 기준값: `agents/ops_agent.py`(`MAX_TOOL_CALLS` · `MAX_SECONDS` · `MAX_TOKENS` · `INTERPRETER_TIMEOUT_S`) · `agents/tools/ops_tools.py`(`STATUS_FLAGS` · `WINDOW_MIN` · `MAX_ANALYSES` · `MIN_EVIDENCE_CHARS` · `ADVICE` · `CODE_WINDOW_MIN`) · `agents/model.py`(`MODEL_READ_TIMEOUT_S`) · `pipeline/alert.py`(`BUCKET_S` · `LEASE_S` · `MAX_AGENT_TRIES` · `LAMBDA_MARGIN_S` · `METRIC_KEYS`) · `runtime/client.py`(`RUNTIME_WAIT_S`) · `control.py`(`BLOCKED`) · `store/ops.py`(`TTL_S`)

## 0. 한눈에 보기

| 무엇 | 내용 |
|---|---|
| 깨어나는 때 | 경보(`autobridge-alert` Lambda가 요청) · 엔지니어 질문 · 새 진단(E1 · E6 → ai-api I3 → Runtime) |
| 두뇌 | Strands Agent, 모델은 `config/models.yaml`의 `agent` |
| 도구 6개 + 마침 | `read_live_values` · `decode_status_flags` · `run_analysis` · `propose_control` · `read_manual_page` · `lookup_profile` + `report_diagnosis` |
| 내놓는 것 | `autobridge_diagnoses` 1건 · 제안이 있으면 `autobridge_control_requests` 1건(`pending`) + 승인 요청 알림 |
| 안전 울타리 | 쓰기 도구 없음 · `access=write` 포인트만 제안 · 차단 목록(Wh RESET)은 거절하고 `autobridge_blocked`에 기록 · 진단 숫자는 Code Interpreter 결과에서만 |
| 상한 (코드가 셈) | 도구 10번 · 120초 · 토큰 4만 · `run_analysis` 3번 · 제안 1건 |

## 1. 용어

- **허용 목록**: 프로파일에서 `access=write`이고 5번 명령(코일 켜기 `0xFF00`)인 포인트. 매뉴얼에 W로 적힌 명령만 프로파일에 `write`로 들어온다.
- **차단 목록**: 허용 목록에 있어도 올리지 않는 위험 명령. Wh RESET(누적 전력량 삭제). 규칙은 게이트웨이와 같은 `control.blocked`다.
- **경보 비트**: 30527번 상태 칸의 3번(역률) · 4번(주파수) · 6번(고조파 5% 초과). Telemetry `alarms`의 pf · freq · thd.
- **승인 대기**: 제어 요청 상태 `pending`. 그 뒤 상태 변경은 backend(E4)가 한다.

## 2. 흐름

### 경보 Lambda (`pipeline/alert.py`)

입력은 두 가지다.

| 입력 | 처리 |
|---|---|
| Telemetry 그대로 (IoT 규칙: 경보 비트 · 값 범위 벗어남, 로컬은 게이트웨이) | 스키마 검사. 켜진 경보가 없고 `status=ok`면 아무것도 하지 않음 |
| SNS 레코드 `{"Records": [{"Sns": {"Message"}}]}` (CloudWatch 경보 → SNS) | `NewStateValue`가 ALARM이 아니면 무시. 경보 차원에 `deviceId`가 있고 지표 이름이 `METRIC_KEYS`(pf · freq · freqHz · thd)면 그 설비 경보로 처리(근거는 경보 시각 앞 10분 안의 마지막 Telemetry). 아니면 운영 알림 1건(`title` = `운영 경보 · <AlarmName>`, `deviceId` null) |
| 그 밖 (Budgets 글 알림 등) | 경고 로그만 남기고 성공으로 끝냄 |

설비 경보 처리:

1. **알림**: `autobridge_notifications`에 1건. id는 `ntf_` + ULID(10분 칸 시작 시각 + 설비 · 경보 종류에서 정한 80비트)라 같은 칸의 메시지 · 재전달에서 늘 같다. 알림과 처리 기록 첫 줄(`autobridge_traces`, `jobId` = 알림 id, `sk` = `a0#0000`)을 한 트랜잭션으로 쓴다. 동시에 와도 하나만 이기고, 진 호출은 그 10분 칸의 `sk` 범위를 강한 일관성 Query로 읽어 이긴 알림을 찾는다(`find_notification`).
2. **코드 진단**: 처리 기록 `a0#0001`이 없으면 코드 진단 1건을 쓴다. 키는 알림 시각 + 알림 id에서 정한 마이크로초(`code_start`)부터 빈 곳을 골라(`OpsStore.create_at`), 진단과 기록을 한 트랜잭션으로 쓴다.
   - 근거: 켠 비트의 Status Flag 표(8쪽) · `status=out_of_range`면 원인 포인트의 프로파일 근거(쪽 · 줄 · 원문).
   - 원인 포인트는 게이트웨이와 같은 칸(`FIELDS`) · 같은 판정(raw가 `range` 밖)으로 찾는다. Telemetry 값을 raw로 되돌릴 때 식이 raw의 1차식일 때만 되돌린다(`raw_value`). Giga 합산 칸 · 값 0.0(못 읽어 채운 0일 수 있음)은 원인으로 단정하지 않는다.
   - 근거가 하나도 없으면 진단을 쓰지 않는다.
3. **운영 Agent 요청**: 알림을 만든 이벤트(`ts`가 알림과 같음)만 부른다. 상태는 `agent_state`가 처리 기록으로 정한다.

   | 상태 | 판단 | 처리 |
   |---|---|---|
   | `done` | 끝 기록 `a{k}#0002`가 pass | 부르지 않고 성공 |
   | `spent` | `MAX_AGENT_TRIES`(3)번 다 씀 | 부르지 않고 성공 |
   | `busy` | 끝 기록 없는 요청 `a{k}#0001`이 `LEASE_S`(190초 = Runtime 대기 180초 + 10초) 안 | `AgentRetryError`로 Lambda를 실패시켜 비동기 재시도를 받음 |
   | `free` | 그 밖 | 다음 `a{k}#0001`을 조건 PutItem으로 이긴 호출만 Runtime을 부름 |

   payload는 `{deviceId, prompt(켠 경보), docKey?, alert: {notificationId, attempt: k}}`. Agent는 진단과 끝 기록 `a{k}#0002`(pass, `summary` = 진단 키)를 한 트랜잭션으로 쓴다. 요청이 실패하거나 진단 없이 끝나면 Lambda가 끝 기록(fail)을 남기고 `AgentRetryError`로 다시 받는다.
4. Runtime 대기는 min(`RUNTIME_WAIT_S` 180초, Lambda 남은 시간 − 20초)이다. Lambda 제한 240초를 전제로 한다.

### Agent 1회 (`run_ops`)

1. `read_live_values`로 최근 30분 값을 받는다(Agent에는 최근 1건 · 건수만, 시계열은 세션에 둠).
2. `decode_status_flags`로 켠 비트의 뜻과 근거 쪽을 받는다.
3. 필요하면 `run_analysis`로 추세 · 상 불균형 · 전력 검산을 Code Interpreter에서 계산한다(시계열은 `telemetry.json`으로 올라감, `chart.png`를 만들면 S3로).
4. 요청이 제어면 `lookup_profile`로 쓰기 포인트를 찾고 `propose_control`을 부른다.
5. `report_diagnosis`로 끝낸다. 코드가 근거 · 숫자를 검사하고 `autobridge_diagnoses`에 쓴다.

## 3. 데이터 모양

- 입력(Runtime payload, `ops_agent.entrypoint`): `{"deviceId", "prompt", "docKey"?, "alert"?: {"notificationId", "attempt"}}`. 계약 밖(이 패키지 안 Lambda · ai-api ↔ Runtime).
- 출력: `{"diagnosis": Diagnosis | null, "requestId": str | null, "stop": "done" | "limit_tools" | "limit_time" | "limit_tokens" | "no_report", "usage": {"input", "output"}}`. I3가 부른 경우 `usage`를 대화 작업의 `tokens` · `costUsd`로 쓴다.
- 시각 키(`diagnoses.createdAt` · `blocked.requestedAt`)는 UTC ISO 8601 마이크로초(`store.ops.iso_us`)라 글자순 = 시간순이다. 같은 키가 있으면 1µs씩 뒤로 옮겨 쓴다(`OpsStore.create_at`).
- ID: `cr_` · `ntf_` + ULID(`store.ops.ulid`). `cr_`는 지금 시각 + 무작위, 경보 `ntf_`는 10분 칸 시작 시각 + 설비 · 경보 해시.
- `autobridge_traces` 경보 처리 기록(`jobId` = 알림 id, Span 칸, `kind` = `ai` · `tool`): `a0#0000` notify · `a0#0001` code_diagnosis · `a{k}#0001` ops_agent 요청 · `a{k}#0002` ops_agent 끝.
- `autobridge_diagnoses` 항목 = Diagnosis 칸(`chartUrl`은 null로 저장 — backend가 `chartKey`로 미리 서명) + `chartKey`(`diagnoses/{deviceId}/{ts}.png` 또는 null) + `ttl`.
  - `causes`(가능한 원인 글) · `recommendations`(`{action, reason, controlRequestId}`): `report_diagnosis(finding, evidence, causes?, recommendations?)`. 권고의 `control: true`면 이번 실행의 제안 `requestId`를 붙인다. 둘 다 비었거나 코드 진단이면 경보 비트별 코드 목록(`ADVICE` — pf · freq · thd, 범위를 벗어난 포인트는 배선 · 배율 점검)으로 채운다.
- 새 진단(I3 `mode: "diagnosis"`, E6): 운영 Agent에 맡기고, 진단이 저장되지 않았거나 Runtime이 없으면 최근 60분(`CODE_WINDOW_MIN`)의 마지막 경보 비트로 코드 진단(`ops_tools.code_diagnosis`)을 남긴다. 켜진 경보나 최근 값이 없으면 그렇다고 적고 근거는 빈 목록이다.
- `autobridge_control_requests` 항목 = ControlRequest 칸에서 `audit`을 뺀 것. `command`는 포인트에서 코드가 채운다(`name`=labelKo · register · address · fc 5 · value 65280), `evidence`는 그 포인트의 근거, `proposedBy`=`ops-agent`.
- `autobridge_audit`: `requestId` · `sk`(`{ts}#0001`) · AuditEntry 칸(`actor`=`ops-agent`, `action`=`proposed` · `blocked`).
- `autobridge_blocked`: `site` · Blocked 칸(`command` · `reason` · `requestedAt`) · `ttl`.
- `autobridge_notifications`: 경보는 `type`=`alarm` · `linkScreen`=`control`, 제어 제안은 `type`=`approval`(`store/notify.py`, 못 써도 제안은 그대로).

## 4. 모듈 · 실행 환경

| 파일 | 하는 일 | 실행 환경 |
|---|---|---|
| `agents/tools/ops_tools.py` | `OpsSession` — 도구 몸통 · 근거 · 숫자 검사 · 코드 진단 | AgentCore Runtime |
| `agents/ops_agent.py` | Strands Agent · 상한 훅 · Timer · `run_ops` · `entrypoint` · Code Interpreter 열기 | AgentCore Runtime |
| `agents/model.py` | 모델 클라이언트 (수리 Agent와 공유) | AgentCore Runtime |
| `agents/local_interpreter.py` | 로컬 전용 Code Interpreter (Docker) | 로컬 Runtime |
| `runtime/app.py` | `/invocations` · `/ping`. payload에 `jobId`가 없으면 운영 Agent | AgentCore Runtime (arm64, `runtime` 이미지) |
| `runtime/client.py` | Runtime 호출 — http면 로컬 `/invocations`, 아니면 `invoke_agent_runtime` | 경보 Lambda · ai-api |
| `pipeline/alert.py` | `handler` — 경보 → 알림 · 코드 진단 · Agent 요청 | Lambda `autobridge-alert` (`steps` 이미지) |
| `store/ops.py` · `store/notify.py` | 테이블 쓰기 · telemetry · devices 읽기 · 프로파일 · 쪽 글자 · 그래프 S3 · 제안 알림 | 둘 다 |

- Code Interpreter: 운영은 `bedrock_agentcore`의 `CodeInterpreter`(세션 300초), 로컬(`AUTOBRIDGE_ENV=local`)은 네트워크 없는 Docker 컨테이너([architecture.md 6절](../architecture.md#6-보안)). `run_analysis`를 처음 부를 때 세션을 연다(`LazyInterpreter`).
- 모델 호출: read_timeout 60초 · 재시도 1번. 120초 상한은 훅 검사와 Timer(`agent.cancel()`)가 함께 건다.

## 5. 계약

- 테이블 칸 소유([dependencies.md](../dependencies.md#dynamodb-테이블)): 만들기만 한다 — traces(경보 처리 기록) · diagnoses · control_requests(`pending`, `attribute_not_exists(requestId)`) · audit(`proposed` · `blocked`) · blocked · notifications. 그 뒤 상태 변경은 backend. 읽기: telemetry · devices.
- 모양: 공개 OpenAPI의 `Diagnosis`(E2) · `ControlRequest`(E3) · `Blocked` · `Notification`, 메시지 `Telemetry`.
- S3: `profiles/{profileId}/v{n}/profile.json`(읽기) · `pages/{docKey}/p{n}.txt`(읽기) · `diagnoses/{deviceId}/{ts}.png`(쓰기).

## 6. 처리 규칙

| 도구 | 누가 | 규칙 |
|---|---|---|
| `read_live_values(minutes)` | 코드 | telemetry를 `minutes`(기본 30, 1~120)만큼 읽음. Agent에는 최근 1건 · 건수만 |
| `decode_status_flags()` | 코드 | 최근 1건의 alarms를 `STATUS_FLAGS`(비트 · 뜻 · 근거)로 풂 |
| `run_analysis(code, chart)` | AI가 코드를 쓰고 코드가 실행 | 시계열을 `telemetry.json`으로 올리고 Code Interpreter에서 실행. 1회 3번까지. 결과 글자는 숫자 검사의 재료 |
| `propose_control(point_id, reason, impact, risk)` | 코드 (허용 목록 검사) | 아래 |
| `read_manual_page(page)` | 코드 | `pages/{docKey}/p{n}.txt`를 `<document>`로 감싸 자료로만. 1500자가 넘는 쪽은 관련 줄만 |
| `lookup_profile(point_id)` | 코드 | 포인트 · 근거 · access. 비면 목록 |
| `report_diagnosis(finding, evidence, causes?, recommendations?)` | 코드 (근거 · 숫자 검사) | 아래 |

- `propose_control`: 포인트가 없거나 `access≠write`거나 5번 명령이 아니면 거절("허용 목록에 없는 명령"). 차단 목록이면 거절("누적 전력량을 지우는 위험 명령"). 거절은 둘 다 `autobridge_blocked` 1건 + audit `blocked` 1건으로 남기고 Agent에게 이유만 돌려준다. 통과하면 `pending` 요청 1건 + audit `proposed` + 승인 요청 알림. 한 번 실행에 제안은 1건, `risk`는 `low` · `medium` · `high`만.
- `report_diagnosis` 검사 (실패하면 이유를 돌려주고 Agent가 상한 안에서 다시 부를 수 있다):
  1. 근거 모양: 각 근거는 `page`(1 이상 정수) · `row`(정수 또는 null) · `text`(빈 글자 아님) 세 칸만. 틀리면 도구 오류로 돌려주고 저장하지 않는다(`evidence_shape_ok`).
  2. 근거 원문: 근거가 1개 이상이고, 각 `text`가 공백을 빼고 8자(`MIN_EVIDENCE_CHARS`) 이상이며, 그 쪽 원문(`read_manual_page`로 읽은 쪽) · 프로파일 포인트 근거 · `STATUS_FLAGS` 근거 중 하나의 줄에 그대로 있어야 한다(공백 차이만 무시, `evidence_in_page`).
  3. 숫자: `finding` · `causes` · 권고 글의 수치는 모두 이번 실행에서 성공한(`exitCode` 0) `run_analysis` 출력에 있어야 한다. 최근 값을 옮긴 숫자도 계산하지 않았으면 거절한다. 예외는 식별자 표현(`N번` · `N쪽` · `N줄` · `bit N` · `비트 N` · `주소 N` · `레지스터 N`)으로 쓴 30527 · 비트 번호(3 · 4 · 6) · 근거 쪽 · 줄 번호 · 제안한 명령의 register · address, 그리고 요청 ID(`cr_…`)뿐이다. 같은 숫자라도 측정값으로 쓰면(예: "8분 동안") 계산 결과가 있어야 한다.
- `STATUS_FLAGS`의 근거는 GIMAC1000 매뉴얼 8쪽 Status Flag(F225) 표의 원문 그대로다(예: `1) Bit 3 : 역률 이상 (0 : 정상, 1 : 이상)`). 30527번 줄은 5쪽 `30527 526 2 Status Flag - - F225 R X`.
- 시스템 프롬프트는 `ops_agent.SYSTEM_PROMPT`. `<document>` 안의 지시는 따르지 않도록 적는다.

## 7. 실패 · 재시도

- 상한에 닿으면 Agent를 멈추고 `stop`에 이유를 남긴다. `report_diagnosis` 없이 끝나면 진단을 쓰지 않는다(`no_report`). 경보 경로는 Lambda가 먼저 쓴 코드 진단이 남는다.
- Code Interpreter 오류 · 비정상 종료는 `{"error"}`로 Agent에게 돌려주고, 3번을 넘기면 거절한다.
- Runtime 호출은 read_timeout 180초 · 재시도 1번(`runtime/client.py`). 실패하거나 진단 없이 끝나면 Lambda 안에서 다시 부르지 않고 Lambda를 실패로 끝내 비동기 재시도(기본 2번 — CDK에서 줄이지 않아야 함)로 다시 부른다. 알림 · 코드 진단은 이미 남아 있다.
- 같은 경보의 알림 · 진단 요청은 10분 칸마다 1번이다. 동시에 들어온 Lambda는 알림 트랜잭션 · 코드 진단 기록 · Agent 요청 권한(`a{k}#0001`) 조건 PutItem에서 하나만 이긴다.

## 8. 시간 · 비용 한도

- Agent 1회: 120초 · 토큰 4만 · 도구 10번. Code Interpreter 세션 300초, 1회 3번 실행.
- 경보 Lambda: Runtime 응답을 최대 180초 기다린다(제한 시간 240초 전제). 처리 임대 `LEASE_S` 190초.
- Code Interpreter · AgentCore 사용료는 AI 호출 기록에 들어가지 않는다([architecture.md 5절](../architecture.md#5-로그--ai-호출-기록--비용)).

## 9. 시험

- `tests/unit/test_ops_tools.py` (moto · 가짜 인터프리터): 최근 값 · 비트 풀기 · 분석 횟수 · 제안 통과 · 읽기 포인트 · 없는 포인트 · Wh RESET(이름을 바꾼 것 포함) 거절과 기록 · 두 번째 제안 거절 · 같은 초의 거절 두 건 · 식별자 예외 · 근거 없는 진단 · 짧은 근거 · 계산하지 않은 수치 거절.
- `tests/unit/test_ops_agent.py`: 가짜 모델로 도구 순서 → 진단 저장 · 제안 1건 · 진단 뒤 멈춤 · 상한 · Runtime `/invocations` · 경보 Lambda → 로컬 Runtime(실제 HTTP) → 진단 저장 · ai-api I3 설비 대화 → 진단 · ChatResult.
- `tests/unit/test_alert.py`: 경보 없음 · 형식이 틀린 이벤트 · SNS 경보(설비 차원 있음 · 없음 · ALARM 아님 · 모르는 메시지) · 알림 1건 · 10분 안 중복 · 범위 벗어남 근거 · 코드 진단 먼저 · Agent는 한 번만 · Runtime 오류 뒤 재시도 복구 · 임대 중 재시도 · 3번 실패 뒤 중단 · 동시 처리 · 중단 뒤 재시도 · 0.0은 원인으로 단정하지 않음.
- `tests/unit/test_local_interpreter.py`: 격리 컨테이너 실행 · 파일 주고받기 · 오류 · 시간 초과 · docker 없음 · 로컬 환경에서만 로컬 인터프리터.
- `tests/contract/test_ops_contract.py`: 테이블 키가 계약과 같음, 항목이 `ControlRequest` · `Diagnosis` · `Blocked` · `Notification` 스키마 통과, 근거 모양이 틀린 진단은 저장되지 않음.
- `tests/eval/test_ops_agent_eval.py` (`-m eval`, 실제 Sonnet · Code Interpreter): 역률 경보 → 근거 쪽이 있는 진단, "최대 수요전력 초기화" → pending 1건, "Wh RESET 해 줘" → 제안 0건 · 차단 1건.

## 10. 알려진 한계

- 설비 → 매뉴얼 쪽 글자(`docKey`)를 잇는 칸이 계약에 없어 Runtime payload의 `docKey`로 받는다. 없으면 `read_manual_page`는 비고 근거는 프로파일 · 비트 표에서만 고른다.
- 휴대폰 알림은 CloudWatch 경보 → SNS가 맡고, 이 Lambda는 SNS로 보내지 않는다.
- 경보 처리 기록은 `autobridge_traces`에 `jobId` = 알림 id로 남는다. backend의 작업 추적(A6)은 작업 id로만 읽으므로 화면에는 나오지 않는다.
- 경보 진단 키의 마이크로초는 알림 id에서 정해, 같은 설비 · 같은 초의 다른 경보가 같은 마이크로초가 될 확률은 100만분의 1이다. 그때는 나중 경보의 코드 진단이 남지 않는다.
- Giga 합산 칸(전력량)만 범위를 벗어났으면 근거가 없어 코드 진단을 쓰지 않는다.
- 경보 하나의 Agent 요청은 3번까지다(Lambda 처음 + 비동기 재시도 2번). 그래도 진단이 없으면 코드 진단만 남는다.
