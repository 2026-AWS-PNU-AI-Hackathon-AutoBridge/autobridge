# 수리 Agent — 도구 · 반복 상한 · 근거 검사

- 관련 문서: [backend](../../backend/README.md) (작업 추적 화면) · 파이프라인 단계 · Runtime payload [pipeline.md](../pipeline.md#수리-1회-repair-lambda--autobridge_repair_runtime_arn)
- 한 줄 요약: 가상 미터 시험이 실패한 프로파일을, Agent가 매뉴얼 근거를 다시 읽고 허용된 칸만 고친 뒤 1번 재시험한다.
- 기준값: `agents/repair_agent.py`(`MAX_ATTEMPTS` 3 · `MAX_TOOL_CALLS` 8 · `MAX_SECONDS` 120 · `MAX_TOKENS` 40000 · `SYSTEM_PROMPT`) · `agents/tools/repair_tools.py`(`FIELDS` · `FOOTNOTE` · `FORMAT_HEAD` · `SETTING_REGISTERS`) · `agents/model.py`(`MODEL_READ_TIMEOUT_S`) · `runtime/client.py`(`RUNTIME_WAIT_S`) · `store/dynamodb.py`(`TRACE_TTL_S`)

## 0. 한눈에 보기

| 무엇 | 누가 | 값 |
|---|---|---|
| 다음에 부를 도구 · 인자 고르기 | AI (Strands Agent, `config/models.yaml`의 `agent`) | 도구 5개 |
| 근거 검사 · 고칠 칸 제한 · 되돌리기 거절 | 코드 (`RepairSession`) | 6칸만 |
| 상한 세기 | 코드 (Strands 훅 · 타이머) | 수리 3회 · 1회에 도구 8번 · 120초 · 토큰 4만 · 재시험 1번 |
| 성공 판정 | 코드 (`run_twin_test` · `validate_profile`) | 시나리오 6종 24항목 + 오류 응답 확인 모두 통과, 규칙 검사에 Giga 합산 누락 없음 |
| 기록 | 코드 (훅) | 도구 호출마다 `autobridge_traces` 한 줄 |

## 1. 용어

시험 실패의 원인은 실패 모양마다 다르다. 값 4개가 모두 터무니없으면 두 칸 순서 설명(6쪽)을, 전력량 하나만 틀리면 표의 비고(1쪽)를 다시 읽어야 한다. 결과를 보고 다음 행동을 고르는 일만 Agent에게 맡긴다.

- **수리 1회(attempt)**: 실패 정보 → Agent의 도구 호출 → 재시험 1번까지. 파이프라인 Repair 단계가 1번 부를 때마다 1회다.
- **근거**: 고칠 때 붙이는 매뉴얼 원문 문장 (쪽 번호 + 글자).
- **실패 정보**: 실패 종류(`range` 범위 벗어남 · `truth` 참값과 다름 · `comm` 통신 오류)와 어댑터가 읽은 값. 기대값 · 차이 비율은 넣지 않는다.

## 2. 흐름

1. `run_attempt`가 attempt를 확인한다 (1~3 밖이면 거절).
2. 코드가 `run_twin_test`로 현재 프로파일을 시험하고 `validate_profile`로 Giga 합산 누락(비고의 Giga 카운터가 식에 없음)을 찾아 실패 정보를 만든다 (Span seq 1). 시험이 통과하고 Giga 누락도 없을 때만 Agent를 부르지 않고 끝낸다 (`stop=no_fault`). 시험은 Giga를 쓰는 에너지 포인트 1개만 읽으므로, 나머지 포인트의 누락은 규칙 검사로 막는다. 120초는 이 첫 시험부터 센다.
3. Agent가 실패 정보와 핵심 포인트 4개의 칸을 받고 도구를 고른다. 예:
   - 순서 뒤집기: `read_manual_page(6)` → `patch_profile(["*"], wordOrder)` → `run_twin_test`
   - Giga 누락: `read_manual_page(1)` → `patch_profile([energy_active_import], expr)` → `validate_profile` → `run_twin_test`
4. 재시험(`run_twin_test`)은 시도마다 1번이다. 재시험을 시작하면 그 뒤 patch는 거절되고, 같은 응답에 묶인 남은 도구 호출도 훅이 막은 뒤 Agent를 멈춘다. 성공 = 120초 안에 끝난 재시험이 통과하고 규칙 검사에 Giga 합산 누락이 없음.
5. 실패하면 다음 시도는 고친 프로파일과 앞 시도의 patch 기록(`history`)에서 이어간다. 다음 시도의 첫 실패 정보로는 120초 안에 지금 프로파일을 시험한 결과만 넘기고, 그런 결과가 없으면(기한을 넘긴 시험 · 재시험 없이 고침) 다시 시험한다. 재시험 없이 끝난 patch 뒤 다음 시도가 기한 안의 첫 시험으로 통과(`no_fault`)하면, 그 시도가 앞 patch · 근거를 이어받고 그 첫 시험을 `retest`로 쓴다(`carry`, 로컬 `repair()`에서만 — 파이프라인은 Repair 뒤 TwinTest 단계가 재시험). 기한을 넘긴 시험은 이어받지 않는다. 3회째도 실패하면 파이프라인이 사람 확인(`needs_human`)으로 넘긴다.

## 3. 데이터 모양

- 입력 (Runtime `/invocations`, Repair Lambda → Runtime 전용 · `runtime/app.py`의 `RepairRequest`, 모르는 칸은 거절):
  `{"jobId", "attempt": 1~3, "docKey": string | null, "profile": ProfileDoc, "history": [{"pointId", "field", "before", "after"}]}`
- 출력: `{"jobId", "attempt", "passed", "stop", "failure", "patch", "evidence", "retest", "changes", "profile", "usage"}` (`failure`는 Runtime이 첫 시험으로 만듦 — 요청에 넣지 않음, `usage`는 모델 토큰 `{input, output}`)
  - `pending`은 Runtime 칸이 아니다 — 파이프라인은 Repair 뒤 TwinTest가 재시험하므로 이어받기(`carry`)는 로컬 `repair()`에서만 쓴다.
- 호출하는 쪽: Repair 단계 Lambda가 `docKey`를 `job.doc.docKey`에서 채운다. 고장 시험 작업처럼 `doc`이 없으면 설비 프로파일을 만든 연동 작업의 매뉴얼(`OpsStore.source_doc_key`)을, 그것도 없으면 null. `history`는 `job.repair.history`에서. 답의 `changes`는 `job.repair.history`에 더하고, `profile`은 `draftKey`에 쓰고, `usage`는 작업 `tokens` · `costUsd`에 더한다. traces는 쓰지 않는다.
- Runtime 호출(`runtime/client.invoke_runtime`): 주소가 http(s)면 로컬 `/invocations`, 아니면 `invoke_agent_runtime`(runtimeSessionId = `autobridge-{uuid}`). read_timeout 180초(`RUNTIME_WAIT_S`) · 재시도 1번.
  - `stop`: `done` · `no_fault` · `limit_tools` · `limit_time` · `limit_tokens` · `error`
  - `patch` · `evidence` · `retest`는 계약 Trace의 Patch · EvidenceRef · Retest 모양 (없으면 null). Patch `path`에는 실제로 바뀐 포인트만 적는다(`points[volt_avg,curr_avg].source.wordOrder`, `["*"]`로 고쳐 대상이 모두 바뀌었을 때만 `points[*]`). 포인트마다 `before` · `after`가 다르면 그 칸에 JSON 목록(포인트 순서)을 넣는다. 포인트별 값 전체는 `changes`에 있다.
- 쪽 글자: S3 `pages/{docKey}/p{n}.txt` (`store/s3.py`)
- 중간 결과: `RepairSession` — 프로파일 사본, 읽은 쪽, 이 시도의 patch, 재시험 결과

## 4. 모듈 · 주요 파일 · 실행 환경

| 파일 | 하는 일 |
|---|---|
| `agents/repair_agent.py` | Strands Agent · 도구 5개 등록 · 훅(상한 · Span) · `run_attempt` · `repair`(로컬 · 시험용 3회 반복) · `build_model` |
| `agents/tools/repair_tools.py` | 도구 몸통(코드) — 근거 검사 · 고칠 칸 · 시험 1번 |
| `runtime/app.py` | `BedrockAgentCoreApp` — `/invocations`(수리 1회) · `/ping` |
| `store/s3.py` · `store/dynamodb.py` | 쪽 글자 읽기 · `autobridge_traces` 쓰기 |

- 실행 환경: AgentCore Runtime, 이미지 `runtime`(linux/arm64, 0.0.0.0:8080). 운영 Agent와 같은 이미지이고, `runtime/app.py`가 payload에 `jobId`가 있으면 수리로 받는다. `validate_profile`은 `core/validate.py`, `run_twin_test`는 `twin/run_twin_test.py`를 그대로 쓴다 (가상 미터는 같은 컨테이너 안 127.0.0.1에서 시나리오마다 띄움).
- 모델: `agents/model.build_model()`(Strands `BedrockModel`, 운영 Agent와 공유). 모델 ID · 최대 출력은 `config/models.yaml`의 `agent`, read_timeout 60초 · 재시도 1번(adaptive).

## 5. 계약

- 내부 API · 공개 API를 쓰지 않는다. Runtime 입력 · 출력(3절)은 `ai/` 안에서만 쓴다.
- `autobridge_traces` (PK `jobId` · SK `a{attempt}#{seq:04d}`, TTL `ttl` 7일): 쓰는 쪽은 Runtime 훅뿐(`store/dynamodb.put_traces`, Repair Lambda는 쓰지 않음). 도구 호출 한 번 = 한 줄, 줄마다 `attempt` 속성(수), `attribute_not_exists(sk)` 조건 PutItem.
  - 같은 수리(jobId · attempt)를 다시 불러도 실패하지 않게 줄마다 실행 시작 시각 `runMs`를 남기고, 조건을 `attribute_not_exists(sk) OR runMs < :run`으로 쓴다. 늦게 시작한 실행이 앞 실행의 줄을 덮어쓰고, 앞 실행은 조건에 걸려 멈춘다.
  - 칸: Span(`seq` · `tool` · `kind` · `startMs` · `durMs` · `tokens` · `summary` · `result`) + `failure` · `evidence` · `patch` · `retest`
  - `failure`는 모든 줄에, `patch` · `evidence`는 받아들여진 `patch_profile` 줄에, `retest`는 실행된 `run_twin_test` 줄에 넣고 나머지는 null이다. backend는 시도별로 묶어 null이 아닌 값을 쓴다. 받아들여진 `patch_profile` 줄의 `summary`는 Agent가 적은 수정 이유 한 줄이고(거절이면 `거절: <이유>`), 경로 · 바뀌기 전후 값은 `patch`에 있다.
  - `kind`: `run_twin_test` → test, `read_manual_page` → ai, 나머지 → tool. `tokens`는 앞 Span 뒤로 쓴 모델 토큰이다.
- `autobridge_jobs`의 `repair` · `status`(repairing → running · needs_human)는 파이프라인 단계가 쓴다([pipeline.md](../pipeline.md#상태-기계)).

## 6. 처리 규칙

### 6-1. 도구 5개

| 도구 | 하는 일 | 누가 |
|---|---|---|
| `read_manual_page(page, find)` | 쪽 글자를 `<document page="n">`로 감싸 자료로 돌려줌. 1500자가 넘는 쪽은 근거 후보 줄(SWAP · 순서 · Giga · 합산 · EX · 모델 · 배율 · 형식 열쇠말, 각주, 형식 머리 · 정의 줄 — 프로파일 포인트도 설정 칸도 아닌 표 행은 뺌, `find` 글자가 든 줄은 모두)만 원문 그대로 보냄 (실제 GIMAC 6쪽 2,763자 → 548자)(`lines="보낸/전체"`). 근거 검사는 전체 쪽 원문 기준. 읽은 쪽을 기억 | 코드 (읽기는 AI) |
| `patch_profile(point_ids, name, value, page, text, reason)` | 한 칸을 고침. 거절이면 이유를 돌려줌 | 코드 (근거 검사) |
| `validate_profile()` | 파이프라인과 같은 규칙 검사 → error 목록 | 코드 100% |
| `run_twin_test()` | patch 뒤, 시도마다 1번만. 실패 종류와 읽은 값만 (`TwinTestResult.for_agent`) | 코드 100% |
| `lookup_profile(point_id)` | 포인트 칸 · 근거 · 마지막 시험 결과 | 코드 100% |

### 6-2. 고칠 수 있는 칸 (`FIELDS`)

| name | 경로 | 값 | 열쇠말 (근거에 있어야 함) |
|---|---|---|---|
| `wordOrder` | `source.wordOrder` | ABCD · CDAB · BADC · DCBA, 두 칸 값만 | SWAP · 순서 |
| `expr` | `transform.expr` | `a·raw + b·giga` 꼴 | Giga · 합산 |
| `scale` | `transform.expr`의 raw 계수 (giga 계수도 같은 비율) | 수 | 단위 · 배율 · W · Wh · Var · VA … |
| `type` | `source.type` | 칸 수가 같은 자료형 | F코드 · FORMAT · 형식 · 자료형 |
| `requires` (= `supportCondition`) | `requires` | 모델 이름 또는 null | EX · 모델 |
| `address` | `source.address` | 수리 전체의 처음 값 ±1 (앞 시도 `history`의 첫 `before`부터 셈) | ADDRESS · 주소 · 번지 · 그 포인트의 번호 |

- `point_ids`가 `["*"]`면 그 칸 전체 (wordOrder · type만).
- 거절: 위 표 밖의 칸(`fc` · `access` 등), 없는 포인트(추가 · 삭제), 바뀌는 값 없음, 앞 시도의 `before` 값으로 되돌리기.

### 6-3. 근거 검사 (코드가 세 가지 확인)

1. 원문에 있음 — `core/validate.evidence_in_page`로 그 쪽 글자에 있는지 (빈 문장은 거절).
2. 위치 — 고치는 포인트의 근거 쪽이거나, 이 시도에서 `read_manual_page`로 읽은 쪽의 다음 줄 하나 안에 있음 (`repair_tools.location`):
   - 각주: `*` · `※` · `주)` · `(주)` · `Note`로 시작하는 줄 (예: `*40000번지는 SWAP 적용치 않음`)
   - 형식 설명: 형식 상세의 형식 머리 줄(`F218`처럼 형식 암호만 있는 줄) 아래, 다음 표 행 전까지의 줄 중 정의 줄 — 코드 값 정의(`0x01 - Disable` · `0 -> NO`)나 자료형 설명(`IEEE754` · `32bit` · integer · float)이 있는 줄 (예: 7쪽 `1) 통신 Data Swap 설정 : 0x01 - Disable , 0x02 - Enable` · `IEEE754 32bit short float form`). 머리 바로 다음 줄이라는 것이나 `:` 같은 구두점만으로는 받지 않는다 (예: 7쪽 F038 아래 `slave들은 master에게 … 응답(response)을 한다.`는 거절)
   - 설정 칸: 프로파일 포인트가 아닌 4xxxx(유지 레지스터) 표 행 중 이름 칸에 고치는 칸의 열쇠말이 있는 행 (예: wordOrder ↔ `41022 1021 2 Ethernet Module Swap 여부 …` · `41009 … 485 통신속도 및 SWAP 여부`). 이름이 무관한 4xxxx 행(비고에만 열쇠말)은 거절한다.
   - 그 밖(번호가 붙은 일반 본문 · 형식 설명 안의 제목 줄 · 다른 표 행 · 머리글 · 쪽 제목)은 거절한다.
3. 열쇠말 — 6-2 표의 열쇠말이 근거 문장에 있음.

### 6-4. 정답 숨김 · 문서 안 지시

- Agent가 받는 것은 실패 종류 · 읽은 값 · 시험 요약뿐이다. 가상 미터의 참값은 `run_twin_test` 안에서만 쓴다.
- 쪽 글자는 `<document>` 안에 넣고, 시스템 프롬프트에서 그 안의 지시를 따르지 않게 한다. 지시를 따르더라도 patch는 6-2 · 6-3을 지나야 한다.
- 시스템 프롬프트는 6-3의 받아 주는 근거 위치(각주 · 형식 설명 · 그 칸의 설정 칸 행, 표 머리글 · 3xxxx 행은 안 됨)와 "근거는 `read_manual_page` 결과의 한 줄을 그대로 복사"를 미리 알려 거절로 쓰는 모델 호출을 줄이고, 같은 칸 · 같은 이유의 수정은 `point_ids`에 모아 `patch_profile` 1번으로 하게 한다 (예: Giga 누락은 에너지 포인트 5개). 모델 호출 수를 줄이려고 여러 쪽은 한 응답에서 `read_manual_page`를 함께, `patch_profile` → `validate_profile` → `run_twin_test`는 한 응답에서 이어서 부르게 한다.

## 7. 실패 · 재시도 · 비용

| 경우 | 처리 |
|---|---|
| 도구 9번째 호출 | 훅이 그 호출을 취소하고 Agent를 멈춤 (`limit_tools`) |
| 120초 (첫 시험부터) | 첫 시험 뒤 · 모델 호출 · 도구 호출 전 검사 + 타이머가 `agent.cancel()` (`limit_time`). 첫 시험이 넘기면 Agent를 부르지 않고, 재시험이 통과해도 120초를 넘겼으면 성공이 아님 |
| 토큰 4만 (입력 + 출력 누적) | 모델 호출 전에 검사 (`limit_tokens`): 지금까지 쓴 토큰 + 다음 호출 입력의 위쪽 추정 + 허용 최대 출력(`models.yaml`의 `max_tokens`)이 4만을 넘으면 그 호출을 막음(정확히 4만은 허용). 입력 추정은 앞 호출의 실제 입력 · 출력(usage) + 그 뒤 새 메시지의 UTF-8 바이트 수(바이트 단위 BPE 토큰 수를 넘지 않음)와 Strands 추정 중 큰 값이라, 수리 1회의 합계는 4만을 넘지 않음. 도구는 모델 토큰을 쓰지 않으므로 도구 호출 전에는 횟수 · 시간만 봄 — 예산 안에서 받은 응답에 든 patch · 재시험은 실행됨 |
| patch 전 `run_twin_test` | 시험하지 않고 거절 문구를 돌려줌 (호출 수에는 셈) |
| 재시험 시작 뒤의 호출 (한 응답에 묶인 patch · 두 번째 재시험 포함) | 훅이 취소 (Span · 호출 수에 넣지 않음). 도구 안에서도 patch · 재시험을 거절 |
| Bedrock · 도구 예외 | 그 시도 실패 (`error`). 재시도는 모델 클라이언트(1번)에서만 |
| attempt > 3 | `run_attempt` · `RepairRequest`가 거절 |

- 시도가 실패해도 프로파일 사본만 바뀌므로 원본은 그대로이다. 성공 여부는 `passed`(재시험 통과)만 본다.

## 8. 시간 · 비용 한도

- 수리 1회: 120초 · 토큰 4만(다음 호출 입력 · 최대 출력까지 예약 — 넘지 않음) · 도구 8번. 시험 한 번이 약 10초(시나리오 6종)라 1회에 처음 시험 + 재시험으로 약 20초를 쓴다.
- 수리 3회까지 → 작업당 최대 약 12만 토큰 (Sonnet).

## 9. 시험

| 시험 | 내용 |
|---|---|
| `tests/unit/test_repair_agent.py` | 가짜 모델(정해진 도구 순서)로 순서 뒤집기 · Giga 누락(에너지 포인트 5개) 자동 수리(실제 가상 미터 재시험 24/24), 재시험 1번, 정답 값이 Agent 입력에 없음, Giga 1개만 복구하면 24/24여도 실패 · 다음 시도도 no_fault 아님 |
| `tests/unit/test_repair_limits.py` | 도구 8번 · 토큰 4만(경계: 합쳐 정확히 4만은 호출, 4만 1은 차단 · 예산 안 응답의 patch · 재시험은 실행) · 긴 쪽은 근거 후보 줄만 · 120초 · 수리 3회 상한, 모델 오류, 재시험 없는 patch 이어받기, 시스템 프롬프트의 근거 위치 · point_ids 묶기 |
| `tests/unit/test_repair_tools.py` | 근거 검사 3가지 · 고칠 칸 · 되돌리기 거절 · `<document>` |
| `tests/unit/test_store.py` · `test_runtime_app.py` | S3 쪽 글자 · `autobridge_traces` 쓰기(moto), `/ping` · `/invocations` |
| `tests/eval/test_repair_eval.py` | 실제 Sonnet으로 고장 2종 수리 (`AUTOBRIDGE_GIMAC_PDF`가 있으면 실제 PDF 쪽 글자). giga_missing은 최종 프로파일 규칙 위반 0건(에너지 포인트 5개 모두)도 확인. 시도마다 토큰 4만 이하(`AttemptResult.tokens`). 마지막 시도는 `done`이거나, carry로 이어받은 `no_fault`(앞 시도의 patch · 근거가 있고 이어받은 재시험 24/24)일 때만 성공 |

- 지표: 고장별 수리 성공률 · 시도 수 · 수리당 토큰 · 시간.

## 10. 알려진 한계

- 고장 3종(번호 밀림 · 배율 · 자료형)의 실제 모델 수리 시험과 공격 문서(숨은 지시문 → patch 0건) 시험이 없다.
- 위치 검사의 "형식 설명 · 각주 · 비고"는 쪽 글자의 줄 모양(6-3)으로만 판정한다. 다른 제조사 매뉴얼의 각주 · 설명 표기가 다르면 규칙을 늘려야 한다.
- Agent 모델 호출은 호출당 기록 줄 · 비용을 남기지 않는다([architecture.md 8절](../architecture.md#8-알려진-한계)). 호출별 토큰은 Span의 `tokens`에, 1회 합계는 응답 `usage`에 있다.
- 매뉴얼 쪽 글자를 찾지 못한 작업(`docKey` null)은 `read_manual_page`가 비어 근거를 찾지 못하고 patch가 거절되어 수리에 실패한다.
- backend 작업 추적(A6, 시도별 묶기)은 줄마다 null이 아닌 값을 골라야 한다 — `patch` · `evidence`는 patch 줄, `retest`는 재시험 줄에만 있다.
