# 시험 결과 (D1 · D2)

AI가 쓴 `autobridge_tests` · `autobridge_regression`을 읽어 시험 측정 숫자(D1)와 정기 시험 · Agent 평가(D2)를 공개 계약 모양으로 모아 준다. 두 API 모두 읽기만 한다(쓰기 · ai-api 호출 · IoT 없음). 요청 · 응답 칸은 [api.md](../api.md#d-시험-결과). 측정 · 정기 시험을 실행하는 쪽은 ai다 — [../../ai/README.md](../../ai/README.md).

## 용어

| 용어 | 뜻 |
|---|---|
| 측정(`measured`) | 정답표 정확도 · 켬/끔 비교 · 모델 비교 · 자동 시험 24항목 · 고장 5종을 잰 결과. 아직 재지 않았으면 `measured = false` |
| 시험 보고서(`reports`) | 파이프라인 finish 단계가 작업마다 남기는 한 줄 `{jobId, deviceName, result, checkedAt, evidenceUrl}` |
| 정기 시험(RegressionRun) | 등록된 프로파일 전체를 정해진 시간마다 다시 시험한 결과 `{ts, passRate, failed}` |
| Agent 평가(EvalScore) | 같은 테이블의 `{ts, score}` 줄 |

## 흐름

1. `TestRunController`(`/v1/tests/summary` · `/v1/tests/regression`, 로그인 필요).
2. `TestRunService`가 파라미터를 검사하고 `TestsRepository`로 Query한다(`LastEvaluatedKey`가 없을 때까지 이어 읽음).
3. D1: 측정 전 기본값에서 시작해 항목마다 `summary[metric] = item[metric]`. `metric`이 `report#`로 시작하면 `report` 속성을 시험 보고서로 모은다.
4. D2: `ts >= 지금 − range`인 줄을 오래된 순으로 받아 `passRate`가 있으면 `runs`, `score`가 있으면 `evalScores`에 넣는다.

## 저장 (읽기만)

| 테이블 | 키 | 쓰는 쪽 | backend가 읽는 칸 |
|---|---|---|---|
| `autobridge_tests` | PK `scope`(`all` 또는 jobId) · SK `metric` | AI (측정 스크립트 · 파이프라인 finish) | `metric`과 그 이름의 속성 하나 (예: `{scope: "all", metric: "accuracy", accuracy: {value, rows, cells}}`), 보고서는 `report` |
| `autobridge_regression` | PK `site` · SK `ts`(UTC ms, `…Z`) · TTL 30일 | AI (정기 시험) | `ts` · `passRate` · `failed` 또는 `ts` · `score` |

## 규칙

| 항목 | 규칙 |
|---|---|
| `scope` | 비었으면 `all`. `all` 또는 `job_` + ULID 26자가 아니면 400 |
| `range` | 비었으면 `24h`. `24h` · `7d`가 아니면 400 |
| D1 기본값 | `measured=false` · `accuracy {value: null, rows: 60, cells: 420}` · `confidentErrors: null` · `detection {caught: 0, total: 5, matrix: []}` · `tests {passed: 0, total: 24}` · 빈 `onoff` · `scenarios` · `models` · `heatmap {rows: [], cols: [번호, 명령, 칸, 형식, 배율, 단위, 이름], wrong: []}` · `series: null` · 빈 `reports` (계약 D1 예시와 같음) |
| D1 조립 | TestSummary 칸 이름(`measured · accuracy · confidentErrors · detection · tests · onoff · scenarios · models · heatmap · series`)이 아닌 metric과 값 속성이 없는 항목은 건너뛴다. 일부 칸만 있으면 나머지는 기본값. `measured`는 저장값이 `true`일 때만 `true` |
| D1 `reports` | `checkedAt` 최근 순 50개. 모양이 틀린 항목은 건너뛴다 |
| D2 기간 | 하한을 AI와 같은 형식(`yyyy-MM-dd'T'HH:mm:ss.SSS'Z'`)으로 만들어 SK 문자열 비교가 시각 비교가 되게 한다. `failed`가 없으면 `[]`. `ttl` · `site`는 응답에 넣지 않는다 |

- 권한: 로그인하면 누구나. 읽기라 요청 수 제한 · 멱등 키 · 조건부 쓰기는 해당 없다.
- 오류: 400 `VALIDATION_FAILED`(위 규칙), 그 밖 500 `INTERNAL`. 재시도는 SDK 기본만.

## 클래스

| 클래스 (`io.autobridge.api.testrun`) | 하는 일 |
|---|---|
| `TestRunController` | D1 · D2 경로 |
| `TestRunService` | 파라미터 검사, TestSummary · Regression 조립 |
| `TestsRepository` | 두 테이블 Query (페이지 이어 읽기) |

같은 `testrun` 패키지의 `FaultTestController` · `FaultTestService`는 C5 고장 시험이다 — [devices.md](devices.md).

## 한도 · 알려진 한계

- D1은 scope 하나의 항목 수십 개 안팎이라 Query 한 번이다. D2는 최대 7일치를 다 읽는다.
- 측정 전 기본값의 `rows: 60` · `cells: 420`은 계약 예시의 정답표 크기다. 실제 측정은 AI가 쓴 값으로 덮인다.
- Agent 평가(`score`) 줄을 쓰는 AI 코드는 아직 없다. 생기면 `evalScores`에 그대로 나온다.

## 시험

| 시험 | 확인하는 것 |
|---|---|
| `testrun/TestRunServiceTest` | 빈 테이블이면 `measured=false`, 저장 칸 조립 · 모르는 칸 무시, 잘못된 scope · range 400, runs/evalScores 나누기와 기간 하한 문자열 |
| `testrun/TestsRepositoryTest` | 테이블 이름 · 키 조건 · 페이지 이어 읽기 |
| `testrun/TestRunContractTest` (contract) | DynamoDB 항목 → 응답을 `TestSummary` · `Regression` 스키마로. `measured=false` 응답은 계약 예시와 같음 |
