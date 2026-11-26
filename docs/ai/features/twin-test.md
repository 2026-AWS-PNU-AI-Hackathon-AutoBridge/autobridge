# 가상 미터 · 시나리오 · 고장 주입 · 시험

- 관련 문서: [backend](../../backend/README.md) (시험 요약 D1 · 정기 시험 D2) · 가상 미터 서버 [edge-meter.md 4절](edge-meter.md#4-모듈--실행-환경)
- 한 줄 요약: 시험할 때마다 격리된 가상 미터를 띄워 어댑터가 읽은 값을 범위 · 참값 · 물리 검산으로 확인한다.
- 기준값: `twin/meter_model.py`(칸 배치 · `MAX_READ` · `GIGA_WH`) · `twin/scenarios.py`(`SCENARIOS` · `ROUNDS`) · `twin/generic.py`(`CORE` · `GIMAC_CORE` · `GENERIC_SCENARIOS`) · `twin/run_twin_test.py`(`CORE_POINTS` · `TRUTH_REL_TOL` · `PHYSICS_TOL` · `PF_REF` · `TIMEOUT_S`) · `evaluation/measure.py`(`HEATMAP_COLS` · `FIXTURE_GOLD`) · `evaluation/onoff.py`(`REPEATS`) · `store/results.py`(`REGRESSION_TTL`) · `pipeline/limits.py`(`REGRESSION_MARGIN_S`)

## 0. 한눈에 보기

`run_twin_test(profile)` → 시나리오 6종마다 새 가상 미터(임의 포트) → 최소 어댑터로 읽기 → 핵심 값 4개 × 6 = **24항목** 판정 → `TwinTestResult`.

- **측정** (`uv run poe measure`): 정답표 정확도([evaluation.md](evaluation.md) 채점) · 켬/끔 · 모델 비교 · 24항목 · 고장 5종 → 공개 계약 `TestSummary`(D1, `measured=true`) → `--write`면 `autobridge_tests`.
- **정기 시험** (`handle_regression`): EventBridge Scheduler → Step Functions(`entry=regression`) → 등록된 프로파일마다 시나리오 6종 · 고장 5종 → `autobridge_regression`의 RegressionRun 한 줄 (D2).

## 1. 용어

- 실제 장비 없이 "어댑터가 매뉴얼대로 동작한다"까지 증명한다(매뉴얼과 장비가 같은지는 현장 확인 항목). **참값**: 가상 미터가 실제로 담고 있는 값. **24항목**: 핵심 값 4개(`CORE_POINTS`) × 시나리오 6종.

## 2. 흐름

1. 시나리오마다 `MeterServer`(별도 스레드, 127.0.0.1 임의 포트)를 새로 띄우고 pymodbus 클라이언트(시간 제한 `TIMEOUT_S`=1초, 재시도 1번)로 붙는다.
2. 라운드(`ROUNDS`=3)마다 `prepare` → `read_points` → 참값과 비교. 한 항목은 모든 라운드를 통과해야 통과이다.
3. `probe`가 있는 시나리오는 그 칸을 읽어 기대한 예외 코드가 오는지 확인한다. 다르면 `probes`에 `comm` 실패로 남는다.

## 3. 데이터 모양

### 3-1. 가상 미터 칸 배치 (GIMAC1000 흉내)

| 칸 | 주소 (번호) | 형식 | 비고 |
|---|---|---|---|
| 평균 전압 | 4번 명령 0 (30001) | float32 두 칸 | SWAP 적용 |
| 평균 전류 · 순시 유효전력(W) | 2 (30003) · 24 (30025) | float32 | fixture `profile_gimac1000.json`과 같은 번호 |
| 역률 · 주파수(Hz) | 22 (30023) · 30 (30031) | float32 | 게이트웨이 Telemetry의 pf · freqHz (기본 0.95 · 60.0) |
| 최대 디멘드 유효전력(W) | 146 (30147) | float32 | 매뉴얼 2쪽 "MAX 디멘드 유효전력" (EX 전용). 1101번 초기화를 다시 읽는 칸 (기본 82000, 초기화하면 0) |
| 순방향유효전력량(Wh) | 32 (30033) | float32 | Giga 카운터를 합쳐야 참값 |
| 상태 · 경보 비트 | 526 (30527) | uint16 | 3번 역률 · 4번 주파수 · 6번 고조파 |
| Giga 카운터 | 530 (30531) | uint16 | 1 = 10⁹ Wh (가정) |
| EX 전용 칸 | 44~519 | — | 기본 모델이면 섞인 묶음째 오류 02 (가정) |
| 모델 · SWAP 설정 | 3번 명령 1000 (41001) · 1008 (41009) · 1021 (41022) | uint16 | 40000번대는 SWAP 안 함 |
| 쓰기 전용 코일 | 5번 명령 0 (Wh RESET) · 1100 (MAX DEMAND W RESET) | 코일 | 1번 명령(읽기)은 오류 01 |

- 한 번에 124칸까지만 읽는다(넘으면 오류 03). 표 밖(4번 명령 542 이상)은 오류 02이다.
- 참값(`MeterModel.truth()`)은 표준 이름으로 낸다: `volt_avg` V · `curr_avg` A · `power_active_total` kW · `energy_active_import` kWh. 전력 = 3 × 상전압 × 전류 × 역률(3상 4선).

### 3-2. 시험 결과 (`TwinTestResult`)

| 칸 | 내용 |
|---|---|
| `items` | 24항목 — scenario · pointId · failure(`range` · `truth` · `comm` · 통과면 null) · read |
| `scenarios` | 계약 `Scenario` {name, result(pass · site_check · fail), elapsedS, costUsd(0)} |
| `caught` | 검사별로 하나라도 걸렸는지 {range, truth, physics} → 계약 `DetectRow`의 range · truth · physics |
| `probes` | 오류 응답 확인 실패 — scenario · pointId `probe` · failure `comm` · read(받은 예외 코드, 값이 왔으면 null) |
| `for_agent()` | {summary("24항목 중 4 실패" · "… · 오류 응답 확인 1 실패"), passed, total, failed: items와 probes의 [{scenario, pointId, kind, read}]} — 기대값 · 기대 코드 · 차이 비율 없음 |

### 3-3. 측정 결과 (`measure()` → 계약 `TestSummary`)

| 칸 | 값 |
|---|---|
| `measured` | 항상 `true` (측정 전 `false`는 backend가 테이블이 비었을 때 냄) |
| `accuracy` | {value: 칸 정확도 `fieldAccuracy`, rows: 정답 줄, cells: 줄 × 7} |
| `confidentErrors` | 확신 오답 줄의 `register` 목록 (개수 = 채점의 `confidentWrong`) |
| `detection` | 고장 5종 `Detection` (6-3절) |
| `tests` · `scenarios` | `run_twin_test` 한 번의 {passed, total(24)} · `Scenario` 6개 |
| `onoff` | `NamedValue` — 규칙 검사 · 가상 미터 켬/끔 4개. `--manual`이면 가상 미터 2개 + 실제 Bedrock 14개(조건 8 · 3회 달라진 칸 2 · 이름 · 단위 일치율 4) (노랑이 두 번 읽기에서 오므로 규칙 검사 줄은 뺌, 6-5 · 6-7절) |
| `models` | `ModelScore` {model, accuracy, elapsedS, costUsd} — `--manual`이면 읽기 모델 Haiku · Sonnet 2줄(6-7절), `--model-run`이 있으면 그 줄을 더함. 둘 다 없으면 `[]` |
| `heatmap` | rows: 정답 줄의 `register`, cols: `HEATMAP_COLS`(번호 · 명령 · 칸 · 형식 · 배율 · 단위 · 이름 = 채점 7칸 순서), wrong: 틀린 칸 [줄 순번, 칸 순번] (0부터) |
| `series` | `null` — 참값 vs 읽은 값 시계열은 작업 화면 몫 |

`autobridge_tests` 저장: TestSummary를 칸별로 나눠 한 항목씩 — PK `scope`(all 또는 jobId) · SK `metric`(위 칸 이름) · 그 칸 이름의 속성 하나에 값 그대로 (예: `{scope: all, metric: accuracy, accuracy: {value, rows, cells}}`). TestSummary 칸 이름 밖의 속성은 쓰지 않는다. backend는 scope로 Query해 항목마다 `summary[metric] = item[metric]`, `scope`는 키에서 채워 다시 조립한다.

파이프라인 시험 결과: TwinTest 단계는 시험할 때마다 `{scope: <jobId>}`에 `measured` · `tests` · `scenarios`를 덮어써(`put_test_run`) 마지막(수리 뒤 재시험) 결과를 남기고, Finish 단계가 그 작업의 마지막 시험을 `{scope: all}`에 올린다(`publish_test_run`). 그래서 전체 요약의 시험 항목 · 시나리오는 가장 최근에 끝난 작업의 마지막 시험이다. 쓰기 실패는 작업을 막지 않는다.

작업별 시험 보고서 `reports[]`는 파이프라인 Finish 단계가 쓴다 — integration · fault_test 작업이 끝나면(통과 `pass`, needs_human `fail`) `{scope: all | <jobId>, metric: "report#<jobId>", report: {jobId, deviceName, result, checkedAt, evidenceUrl: null}}`을 두 곳에 PutItem(다시 쓰면 덮어씀, 쓰기 실패는 작업을 막지 않음). Catch(fail) · 정기 시험은 쓰지 않는다. backend는 metric이 `report#`로 시작하는 항목의 `report`를 모아 보낸다. `put_summary`는 `reports` 칸을 metric으로 쓰지 않는다.

### 3-4. 정기 시험 핸들러 (`twin/regression.py`)

`handle_regression(event) -> dict` — 파이프라인(`pipeline/steps/twintest.py`)이 `entry=regression`에서 그대로 부른다.

| | 모양 |
|---|---|
| 입력 | `{"entry": "regression", "site": "main"}` — `entry`는 없거나 `regression`(다르면 `ValueError`), `site`가 없으면 `AUTOBRIDGE_SITE` |
| 출력 | `{"site", "ts", "passRate", "failed", "profiles": [{profileId, version, ok, tests: {passed, total}, detection: {caught, total}} 또는 {profileId, version, ok: false, error}]}` |
| 테이블 | `autobridge_regression` 한 줄: PK `site` · SK `ts`(UTC ms, `…Z`) · `passRate` · `failed` · `ttl`(30일 뒤 epoch 초) |

- `ts` · `passRate`(0~1) · `failed`(실패한 profileId)는 계약 `RegressionRun` 그대로이다. 같은 테이블의 `EvalScore`(Agent 평가)는 `score` 칸으로 구분한다.

## 4. 모듈 · 주요 파일 · 실행 환경

- `twin/meter_model.py` 동작 모델(현장 가상 미터와 같은 코드) · `scenarios.py` 시나리오 · `run_twin_test.py` 24항목 시험
- `evaluation/measure.py` 측정 · `poe measure` · `evaluation/onoff.py` 실제 Bedrock 켬/끔 · 모델 비교 · `twin/regression.py` 정기 시험 핸들러 · `store/results.py` 두 테이블 쓰기
- `twin/adapter.py` 최소 어댑터 — `read(fc, address, count)`만 받는 순수 함수라 게이트웨이도 쓴다. 시험장은 Lambda · AgentCore 안의 같은 프로세스(127.0.0.1)이다. 밖으로 연결하지 않는다.

## 5. 계약

- 입력: `ProfileDoc`(camelCase dict). 출력 모양: 공개 계약의 `Scenario` · `DetectRow` · `Detection`, I6 `QuickTestResult`의 passed · total(24)과 같은 숫자.
- 테이블 (둘 다 AI 칸, 3-3 · 3-4절): `autobridge_tests` — 처음엔 `attribute_not_exists(metric)` 조건 PutItem, 있으면 그 칸 속성만 UpdateItem. `autobridge_regression` — 실행마다 새 줄을 `attribute_not_exists(ts)` 조건 PutItem(고치지 않음). 정기 시험은 `autobridge_registry`(Scan) · S3 `profiles/{profileId}/v{n}/profile.json`(등록부의 `s3Key`)을 읽기만 한다. backend를 부르지 않는다.

## 6. 처리 규칙

AI를 부르지 않는다. 모두 코드이다.

### 6-1. 시나리오 6종 (`SCENARIOS`, 시나리오마다 `ROUNDS`=3번 읽음)

| name | 이름 | 미터 상태 |
|---|---|---|
| `normal` | 정상 | 하루 전력 사용 곡선 (3 · 13 · 21시, 낮에 높음) |
| `voltage_swing` | 전압 변동 | 전압 ±11 V · 전류 ±2 A 잡음 (고정 시드) |
| `old_meter` | 오래된 미터 | Giga 2, 전력량을 읽을 때마다 3,000 Wh 늘어 읽는 도중 10억 Wh를 넘음 |
| `error_response` | 오류 응답 | 없는 번호(600)를 물으면 오류 02 |
| `ex_only` | EX 전용 값 | 기본 모델, EX 전용 칸(48)은 오류 02 — 매뉴얼에 없는 동작이라 결과는 `site_check` |
| `comm_delay` | 통신 지연 | 모든 응답 0.2초 늦게 |

### 6-2. 최소 어댑터 (`twin/adapter.py`)

- `readBlocks`를 묶음 안 포인트의 fc마다 먼저 읽고(묶음이 거절되면 포인트마다 따로), 계산식에 `giga`가 있으면 **카운터 → 전력량 → 카운터**로 다시 읽어 사이에 넘어갔으면 한 번 더 읽는다.
- 자료형 `uint16 · int16 · uint32 · int32 · float32`, 두 칸 순서 `ABCD · CDAB`. 계산식은 `raw` · `giga` · 숫자 · `+ - * /` · 괄호만 계산하고 그 밖은 거절한다(`eval` 안 씀).

### 6-3. 고장 5종 (`twin/faults.py`)

`inject(profile, type)`이 프로파일 사본의 모든 포인트에 고장을 넣는다(원본은 그대로, 바뀐 칸이 없으면 `ValueError`). 계산식 고장 2종은 계산식을 구문(ast)으로 읽어 바꾸므로 공백 · 숫자 표기(`1e9` · `1000000000`)와 무관하다. `run_fault_matrix(profile)`이 고장마다 run_twin_test를 돌려 계약 `Detection`을 낸다. 고장 하나는 24항목 중 하나라도 실패하면 잡힌 것이다.

| type (계약 FaultRequest) | 고장 | 바꾸는 칸 | 잡는 검사 (`profile_gimac1000`) |
|---|---|---|---|
| `word_swap` | 순서 뒤집기 | 두 칸짜리 `wordOrder` ABCD ↔ CDAB | 범위 · 참값 · 물리 |
| `address_shift` | 번호 밀림 | `address` + 1 | 범위 · 참값 · 물리 |
| `scale` | 배율 오류 | 계산식에서 raw쪽에 곱하거나 나누는 상수 배율을 뺌 (W → kW 빠뜨림) | 참값 · 물리 |
| `giga_missing` | Giga 누락 | 계산식에서 raw쪽에 더한 giga 항을 뺌 (`(raw + giga * 1e9) * 0.001` → `raw * 0.001`) | 참값 (오래된 미터 시나리오만) |
| `type_mismatch` | 자료형 오류 | `float32` → `uint32` | 범위 · 참값 · 물리 |

### 6-4. 검사 3종 (`run_twin_test.py`)

| 검사 | 판정 | 기준 |
|---|---|---|
| 범위 | 실패 | 칸 값(raw, 계산식 전)이 포인트 `range` 밖이거나 NaN · inf |
| 참값 | 실패 | 계산식 뒤 값이 참값과 상대 0.1%(`TRUTH_REL_TOL`) 넘게 다름 |
| 물리 검산 | 경고만 | 전력이 3 × 전압 × 전류 × 0.95(`PF_REF`)와 ±10% 넘게 다름. 합격 · 불합격에 쓰지 않음 |

- 읽기 오류(예외 응답 · 응답 없음 · 해석 실패)는 `comm` 실패이다. 항목의 실패 종류는 comm → range → truth 순으로 처음 걸린 것이다.
- 시나리오 결과: 항목 실패나 `probes` 실패가 있으면 `fail`, 아니면 `site_check` 시나리오는 `site_check`, 나머지는 `pass`.

### 6-5. 측정 (`evaluation/measure.py`)

- 정확도 · 색 지도 · 확신 오답(`accuracy` · `confidentErrors` · `heatmap`): `--manual`이면 실제 Bedrock "전부 켬" 결과 줄(6-7절)로, 그 문서의 정답 줄만 채점한다 — `data/gold.csv`가 있으면 그 정답표, 없으면 fixture 정답표이고 파이프라인 · `--predictions`는 필요 없다. `--manual`이 없으면 `data/gold.csv`가 있을 때 그 정답표와 `--predictions`(없으면 파이프라인 — 연결 전이라 종료 코드 2), 없으면 `poe eval --dry-run`과 같은 fixture 정답표(`tests/fixtures/gold_gimac1000.csv`)와 dry-run 결과로 채점한다. 채점은 `evaluation.score`의 `score` · `same`을 그대로 쓴다.
- 가상 시험 · 고장: `--profile`(기본 GIMAC 40줄 fixture)에 `run_twin_test` 한 번, 고장마다 `run_fault_matrix`.
- 켬/끔 (`onoff`, 같은 정답표 · 같은 프로파일로):

| name | 값 |
|---|---|
| 규칙 검사 끔 · 확신 오답 | 결과 줄을 모두 초록으로 두고 채점한 확신 오답 수 |
| 규칙 검사 켬 · 확신 오답 | 그대로 채점한 확신 오답 수 |
| 가상 미터 시험 끔 · 고장 탐지 | 고장 5종 중 규칙 검사(`validate_profile`)에 원본에 없던 문제가 새로 나온 수 |
| 가상 미터 시험 켬 · 고장 탐지 | 규칙 검사 또는 가상 시험이 잡은 수 |

- 기준선(챗봇 한 번 호출) · 두 번 읽기 · 표준 사전 켬/끔은 실제 Bedrock으로 처리해야 해서 `--manual`일 때 6-7절대로 잰다.

- 모델 비교 (`--model-run <JSON>`, 여러 번): `{"model": model_id, "records": AI 호출 기록 JSON 줄 경로, "predictions": {docKey: ProfileDoc 경로} 또는 없음}`. 정확도는 predictions를 `evaluate_once`로 채점(없으면 null), 시간은 기록의 `latencyMs` 합, 비용은 토큰 × `config/pricing.json` 단가(architecture.md 6절 비용 식).

### 6-6. 정기 시험 · 일반 가상 미터 (`twin/regression.py` · `twin/generic.py`)

정기 시험:

- 등록부의 프로파일마다 가장 높은 version만 시험한다. 시나리오 6종(24항목) 모두 통과 · 오류 응답 확인 실패 없음 · 고장 5종 모두 탐지면 통과, 핵심 값 4개가 없거나 읽을 수 없으면 실패이다.
- `passRate` = 통과한 프로파일 / 시험한 프로파일 (소수 4자리). 등록된 프로파일이 없으면 1.0 · `failed` []로 한 줄을 남긴다.
- 스케줄(EventBridge Scheduler)과 Step Functions 분기는 infra(CDK) · 파이프라인 몫이다. 이 핸들러는 입력 모양만 받는다.
- 단계 Lambda 안에서 돌므로 남은 시간이 `REGRESSION_MARGIN_S`(60초)보다 적으면 다음 프로파일을 시작하지 않고 건너뛴다(건너뛴 프로파일은 실패로 세지 않고 경고 로그만).

일반 가상 미터 (`twin_scenarios`):

- GIMAC1000 가상 미터는 실제 매뉴얼의 칸 배치를 흉내 내므로 다른 제조사 프로파일을 그 미터로 시험하면 엉뚱한 칸을 읽어 늘 실패한다. 장비 모델이 GIMAC1000이 아니면(모델을 모르면 핵심 값 칸이 GIMAC 배치인지로 가름) 프로파일의 핵심 값 4개(fc · 주소 · 자료형 · 두 칸 순서 · 계산식)대로 참값을 칸에 넣는 미터로 정상 · 전압 변동 · 통신 지연 3종(12항목)을 시험한다. 프로파일 밖의 칸은 잘못된 주소로 답한다. 이 시험은 프로파일 자체의 일관성만 보고 매뉴얼과의 일치는 보지 못하므로 결과는 통과여도 `site_check`다. 고장 주입 시험은 고장을 넣기 전 원본 배치로 미터를 만든다.
- `run_twin_test`가 시나리오를 받지 않으면 이 선택을 쓰므로 파이프라인 TwinTest · 정기 시험 · I6이 모두 같다.

### 6-7. 실제 Bedrock 켬/끔 · 모델 비교 (`evaluation/onoff.py`, `poe measure --manual <docKey>=<PDF>`)

매뉴얼을 조건마다 실제로 처리하고, 결과 줄을 원본 쪽 · 원문 줄 번호로 (docKey, page, line) 열쇠를 붙여 `evaluation.score`에 넘긴다(정답표 열쇠와 같음). 정답표가 여러 문서여도 처리한 문서(docKey)의 정답 줄만 채점하고, 그 docKey · split의 정답 줄이 0이면 Bedrock 클라이언트를 만들기 전에 두 값을 적은 `ValueError`로 멈춘다(`poe measure`는 종료 코드 2, D1 출력 · 저장 없음). 읽기 모델은 models.yaml `reading`, 이름 붙이기는 `interpret`.

| 조건 | 읽기 | 표준화 (7칸 · 노랑) |
|---|---|---|
| 기준선(챗봇 한 번 호출) | Sonnet(models.yaml `interpret`의 모델, 출력 한도 `BASELINE_MAX_TOKENS` 64000)에 PDF 통째로 한 번 — 7칸 + 원본 쪽(page)을 바로 받음 | 없음 — 같은 호출이 이름 · 단위 · 배율을 자유롭게 짓고, 노랑 없음 |
| 두 번 읽기 끔 | AI가 읽은 표만 (`read_ai_rows`, 대조 없음) | `core.standardize` (파이프라인과 같음) |
| 표준 사전 끔 | 두 번 읽기 (`parse_pdf_manual`) | 전부 켬과 같은 `core.standardize` 결과에서 pointId · unit만 AI가 자유롭게 지은 것으로 (`free_names`, 보기 · 후보 없음) |
| 전부 켬 | 두 번 읽기 | `core.standardize` — 코드가 후보를 좁히고 AI가 사전 보기 안에서 고름, 중복 이름 · 후보 여러 개 · 두 번 읽기 불일치는 노랑 |

- 조건마다 `· 칸 정확도`(fieldAccuracy) · `· 확신 오답`(confidentWrong) 두 줄, 그리고 `표준 사전 켬 · 3회 달라진 칸`(같은 읽기 결과에 `core.standardize`를 3번) · `표준 사전 끔 · 3회 달라진 칸`(`free_names`를 3번) — 정답 줄 위치에서 값이 갈린 (위치, 칸) 수, pointId · unit · scale.
- 이름 · 단위 일치율 4줄: `표준 사전 켬 · 이름 일치율` · `표준 사전 켬 · 단위 일치율`(전부 켬) · `표준 사전 끔 · 이름 일치율` · `표준 사전 끔 · 단위 일치율`(사전 끔) — 같은 문서 · split 정답표로 채점한 `perField`의 `pointId` · `unit` (정답 줄 중 그 칸이 맞은 비율, 켬 · 끔 따로).
- 표준화 결과(Point) → 채점 줄은 poe eval과 같은 `rows_from_profile`(열쇠 = 근거 쪽 · 줄)이다. 그래서 표준화가 만들지 못한 줄(번호 체계를 확인하지 못한 줄 등)은 짝 없는 정답 줄(7칸 틀림)이 되고, 노랑 판정도 파이프라인과 같다. 표준 사전 끔은 입력 · 노랑 · 나머지 5칸이 전부 켬과 같아 이름 · 단위의 차이만 남는다. `free_names`는 page · line을 함께 보내고 같은 위치로 답을 받아, 묻지 않은 위치의 답은 버린다.
- 위치 (`Pos` = (원본 쪽, 원문 줄 번호)):
  - 두 번 읽기 켬: `parse_pdf_manual`의 대조 줄을 그대로 `core.standardize`에 넣는다 (표준화가 코드 줄 값 · 위치를 씀).
  - AI만 읽기 · 기준선: AI 답의 줄 번호는 답 안의 순서라(기준선은 답 줄의 page로 쪽을 나눔) 원문 줄과 다르다. `place`가 쪽마다 코드 추출 줄(`code_lines`)과 번호(register) 순서를 맞대어(difflib) 같은 자리끼리 짝짓는다 — 번호를 잘못 읽은 줄도 앞뒤가 맞으면 제자리, 중간 줄이 빠져도 뒤 줄은 제자리, 같은 번호가 두 자리에 있어도 순서대로. 값은 AI 답만 쓰고 코드 줄은 위치에만 쓴다(AI만 읽기는 줄의 page · row를 원문 위치로 바꿔 표준화에 넣음). 원문에 짝이 없는 답 줄은 뺀다.
  - AI만 읽기에서 묶음이 겹친 쪽은 앞 묶음의 답만 쓴다.
- 모델 비교: "전부 켬"을 읽기 모델만 Haiku · Sonnet으로 바꿔 두 번 — 정확도는 위 채점, 시간 · 비용은 읽기(step `parse`) 호출 기록의 `latencyMs` 합 · 토큰 × 단가표.
- 가상 미터 켬/끔은 6-5절 그대로(AI 없음).

## 7. 실패 · 재시도 · 비용

- Modbus 클라이언트가 1번만 다시 보낸다. AI를 부르지 않아 비용은 0이다.

## 8. 시간 · 비용 한도

- 핵심 4개 프로파일 한 번(24항목)에 약 2.5초, GIMAC 40줄 프로파일은 약 10초이다. 대부분 통신 지연 시나리오(0.2초 × 읽기 수, Giga를 쓰는 포인트마다 3번 더)이다.
- 측정(`poe measure`, GIMAC 40줄)은 약 55초(가상 시험 6번), 정기 시험은 프로파일 하나에 약 1분이다. 단계 Lambda 제한(600초) 안에서 시간이 모자라면 남은 프로파일을 건너뛴다(6-6).
- `poe measure --manual`(실제 Bedrock 켬/끔 · 모델 비교)의 소요 시간 · 회당 비용은 아직 재지 않았다.

## 9. 시험

- `tests/contract/test_test_summary.py`가 측정 결과를 공개 계약 `TestSummary` 스키마(OpenAPI `nullable` → JSON Schema)로 검사하고 measured=true · 24/24 · 5/5 · 시나리오 6종을 확인한다.
- `tests/unit/test_measure.py`(fixture 정확도 0.9714 · 색 지도 틀린 칸 4개 · 켬/끔 · 모델 비교 · moto `autobridge_tests` 만들기 → 고치기 · 계약 칸 이름만 · CLI로 쓴 항목을 다시 조립하면 출력과 같음) · `tests/integration/twin/test_regression.py`(moto 등록부 · S3 → 최신 버전만 · 실패 프로파일 · ttl) · `tests/unit/test_onoff.py`(가짜 Bedrock · 실제 `core.standardize` — 이름 · 단위 일치율 켬 1.0 · 1.0, 끔 0.0 · 0.5가 D1 · `autobridge_tests`에, 기준선은 Sonnet에 PDF 바이트 통째로 한 번 · 출력 한도 64000 · 잘리거나 ReadTimeoutError면 null · 측정 클라이언트 read_timeout 900, 번호를 잘못 읽은 줄은 표준화가 포인트를 만들지 않아 두 번 읽기 끔 0.9429 · 전부 켬 1.0, 사전 끔은 이름 20칸 · 단위 10칸 틀림, `place`: 잘못 읽은 번호 · 같은 번호 두 자리 · 중간 줄 누락 뒤 줄 위치, AI 답 줄 번호가 원문과 달라도(30O21 · 빠진 줄) 같은 숫자, 겹친 쪽 기준선 한 번, 없는 docKey · 줄 없는 split이면 Bedrock · 출력 · 저장 없이 종료 코드 2, 한 문서 · 두 문서 정답표에서 같은 숫자, `--manual`만으로 fixture 정답표 · 두 문서 정답표 각각 D1 주 지표가 전부 켬 결과로 채워지고 `autobridge_tests`에 저장 · 다시 조립하면 출력과 같음, 조건 4개의 칸 정확도 · 확신 오답 · 3회 달라진 칸, 모델 비교 정확도 · 시간 · 비용) · `tests/eval/test_measure_eval.py`(실제 Bedrock — 전부 켬 정확도 90% 이상 · 기준선 이상, 두 번 읽기가 확신 오답을 줄임, 사전이 달라진 칸을 줄임, Haiku가 Sonnet보다 쌈).
- `tests/integration/twin/` — 실제 소켓 서버를 임의 포트로 띄운다(`integration` 표시). `run_twin_test`의 연결은 `modbus_link`(기본, 실제 Modbus TCP)와 `direct_link`(같은 프로세스, 단위 시험용)가 있고, `tests/integration/test_pipeline_modbus.py`가 고장마다 둘의 판정이 같은지 본다. `test_generic_twin.py`가 일반 가상 미터를 본다. 프로파일은 `tests/fixtures/profile_gimac1000.json`(GIMAC 40줄, 판정은 핵심 4개). 정상 24/24는 `test_normal_24_of_24`, 고장 5/5는 `test_five_faults_all_caught`.

## 10. 알려진 한계

- 핵심 4개의 칸 번호는 fixture와 같다. EX 전용 칸 범위(44~519)는 가정이다. 그 밖의 칸은 0을 낸다(판정하지 않음).
- 기본 모델에서 EX 전용 칸을 읽을 때의 동작(오류 02)은 매뉴얼에 없어 `site_check`로 둔다.
- 시나리오는 통신 지연만 흉내 내고, 응답이 아예 끊기는 경우는 없다(현장 가상 미터의 `comm` 고장은 [edge-meter.md 4절](edge-meter.md)).
- 계약 `transform.inputs.giga`가 필수라 Giga를 안 쓰는 포인트도 이 칸을 채운다.
- 계약 `TestSummary.confidentErrors`는 `array | null`이라 확신 오답 줄 목록으로 낸다. 개수가 화면에 보이는 숫자이다.
- 6-7절의 표준 사전 끔은 `core.standardize` 결과의 이름 · 단위만 자유 이름으로 바꾼다 (사전이 없는 표준화 경로는 파이프라인에 없음). 기준선은 PDF 통째로 한 번만 묻는다. 출력 한도 16384에서는 GIMAC 표가 잘려 기준선만 64000으로 올렸다(Sonnet 5.5 출력 상한 128K). 그래도 잘리거나 틀에 맞지 않거나 호출이 `ReadTimeoutError` · `ClientError`로 끝나면 쪽마다 나눠 다시 묻지 않고 `기준선(챗봇 한 번 호출) · …` 두 줄의 value를 null(측정 실패)로 두고 나머지 측정은 그대로 낸다 (계약 NamedValue.value는 null 가능).
- 측정용 Bedrock 클라이언트는 read_timeout 900초(`MEASURE_READ_TIMEOUT_S`)이다. Sonnet 16384 토큰 출력이 113~125초 걸려 파이프라인 기본 120초(`core/bedrock.py` `READ_TIMEOUT_S`)를 넘기 때문이다.
- 측정의 규칙 검사는 프로파일 근거 원문으로 만든 쪽 글자를 쓴다(근거 실재 검사는 항상 통과).
