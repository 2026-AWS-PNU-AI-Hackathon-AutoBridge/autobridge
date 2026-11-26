# 연동 작업 (A1~A7)

매뉴얼을 올리고, 요청을 이해하고, 연동 작업을 시작해 진행을 보는 흐름이다. 요청 · 응답 칸은 [api.md](../api.md#a-연동-작업). 파이프라인 단계(문서 읽기 · 표준화 · 시험 · 수리) 자체는 ai 쪽이다 — [../../ai/README.md](../../ai/README.md).

## 흐름

```text
화면 ─A1─▶ backend: doc_ ULID 발급 · 미리 서명 PUT 주소(10분)
화면 ─PUT─▶ S3 uploads/{docKey}/source.{ext}
화면 ─A2─▶ backend: 원본 확인 → ai-api I1 (22초) → Interpretation
화면 ─A4─▶ backend: 본문 검사 → 원본 확인 → jobs PutItem(queued) → 파이프라인 시작 → 202 + Location
                         └ StartExecution(이름 = jobId)  또는 (로컬) ai-api I7
화면 ─A5(2초마다)─▶ backend: jobs · job_logs · job_points 읽기
```

| API | 하는 일 |
|---|---|
| A1 | PDF · XLSX · CSV · WEBM, 최대 30MB. 키 `uploads/{docKey}/source.{확장자}`, Content-Type · 크기를 서명에 넣은 PUT 주소 |
| A2 | `request`(2000자 이하) 검사 → 원본 확인 → ai-api I1 → 응답 그대로 |
| A3 | 음성 원본(WEBM) 확인 → ai-api I2 → 응답 그대로 |
| A4 | 본문 검사(본문 읽기 · `@Valid`, [요청 검사](../conventions.md#요청-검사)) → 멱등 키 → 원본 확인 → `queued` 작업 저장 → 파이프라인 시작 → 202 |
| A5 | 계약 칸만(저장용 칸 제외, 빈 칸은 계약 기본값). 최근 로그 50줄, `review`면 남은 검토 수를 다시 셈, `include=points`면 포인트 전부 |
| A6 | traces 줄을 시도별 `attempts`로 묶음 |
| A7 | 사이트별 최신순, 커서 페이지 |

## 규칙

- **원본 확인**: `uploads/{docKey}/source.` 접두사로 `ListObjectsV2` 한 번. 문서는 PDF → XLSX → CSV 순서로, 음성은 WEBM만 찾는다. 크기가 30MB를 넘으면 400. 없는 키를 `HeadObject`로 확인하면 권한에 따라 403이 와서 "없음"과 구분할 수 없기 때문이다.
- **작업 사이트**: 작업의 `site`(GSI `byRecent` 파티션 키)는 늘 설정값 `AUTOBRIDGE_SITE`다. 요청 값으로 정하면 A7 목록(설정 사이트로 조회)에서 빠진다.
- **`device.site`**: 작업에 그대로 저장하고, B3 승인 때 만드는 설비의 `site`가 된다. 이 값이 설비 목록 C1 · 제어 목록 E3이 읽는 GSI `bySite`의 키다. 그래서 화면은 설정 사이트(G1 또는 고정값 `main`)를 보내야 하고, 빈 값은 400이다(`@NotBlank`). 설정 사이트와 다른 값을 보내면 승인한 설비가 C1 · E3 기본 목록에서 보이지 않는다.
- **문서 종류**: `doc.docType`은 원본 확장자로 정한다(pdf → `text_pdf`, xlsx → `excel`, csv → `bacnet_list`). 스캔 PDF 판정 같은 자세한 종류는 파이프라인이 본다.
- **파이프라인 시작**: `AUTOBRIDGE_SFN_PIPELINE_ARN`이 있으면 Step Functions `StartExecution`(실행 이름 = jobId, 이미 있으면 성공), 없으면 ai-api I7 `/v1/local/pipeline`. 입력은 `PipelineInput {jobId, entry: "full", fault: null, deviceId: null}`. 실행 ARN은 `executionId`에 적는다(`status = queued` 조건).
- **시작 실패**: `job/JobLauncher`가 작업을 `queued` → `failed`로 바꾸고 `error`에 502 Problem(`UPSTREAM_AI_FAILED`)을 남긴 뒤 오류를 그대로 낸다. 응답은 운영(Step Functions)이면 502, 로컬(I7)이면 [ai-api 오류 규칙](../conventions.md#ai-api에서-넘어오는-오류)을 따르고 3초를 넘으면 504 `UPSTREAM_TIMEOUT`이다.
- **A5 기본값**: 파이프라인이 아직 쓰지 않았거나 저장 항목에서 null인 칸은 계약 모양의 기본값으로 채운다(`progress {done 0, total 6}` · `repair {attempt 0, max 3, state idle}` · `tokens 0` · `mode fresh` · `source web` 등). `step`이 `queued`면 null.
- **A5 `result`**: 작업 `type`에 따라 `TwinTestResult`(integration · fault_test) 또는 `ChatResult`(chat · diagnosis)다. 계약 1.8.0의 `Job.result` `anyOf` — [api.md A5](../api.md#a5-작업-진행--결과).
- **A7 커서**: GSI `byRecent`(PK site, SK jobId=ULID)를 내림차순 Query. 커서는 `LastEvaluatedKey`(`{site, jobId}`)를 base64url JSON으로 만든 값이다. 다른 사이트의 커서 · 모양이 틀린 커서는 400. `status` · `type`은 FilterExpression이라 쪽이 비어 있어도 `nextCursor`가 있을 수 있다.
- A4는 `Idempotency-Key` 필수, A2 · A3 · A4는 AI 요청 수 한도를 받는다([conventions.md](../conventions.md)).

## 저장

| 저장소 | backend가 하는 일 |
|---|---|
| S3 `uploads/` | 서명 주소 발급 · 존재 확인 (쓰기는 브라우저) |
| `autobridge_jobs` | A4 `attribute_not_exists(jobId)` PutItem: `jobId · site · type=integration · status=queued · step · progress · doc · request · device · wanted · targetBms · answers · mode · source · connection · createdAt · updatedAt`. 그 뒤 `executionId` · (실패 시) `status=failed` · `error` |
| `autobridge_job_logs` · `autobridge_job_points` · `autobridge_traces` | 읽기만 |

## 클래스

| 클래스 | 하는 일 |
|---|---|
| `upload/UploadController` | A1 경로 |
| `upload/UploadService` | 서명 주소 · 원본 확인 (A2 · A3 · A4도 씀) |
| `interpret/InterpretController` | A2 · A3 경로 — 원본 확인 뒤 `AiApiClient`로 I1 · I2를 부르고 결과를 그대로 준다 |
| `job/JobController` | A4 · A5 · A6 · A7 경로 (A4는 `IdempotentRequests`로 감쌈) |
| `job/JobService` | 작업 만들기 · 조회 · 목록 · 수리 기록 |
| `job/JobTypes` · `job/JobViews` | 요청 · 저장 record와 enum(상태 · 종류 · 문서 종류), 공개 응답 모양(저장 전용 칸 제외 · 계약 기본값) |
| `job/JobRepository` | jobs · job_points · job_logs · traces 읽기/쓰기, 커서 |
| `job/JobLauncher` | 작업 저장 → 시작, 시작 실패면 `failed` (A4 · C5 · E1 · E6 공용) |
| `job/PipelineStarter` | Step Functions 또는 로컬 파이프라인 시작 (A4 · C5 공용) |

## 시험

| 시험 | 확인하는 것 |
|---|---|
| `upload/UploadServiceTest` | 서명 주소 · 크기 · List 한 번 · 403과 없음 구분 |
| `interpret/InterpretControllerTest` | A2 · A3이 ai-api 전에 원본을 확인, 원본이 없으면 AI를 부르지 않음, `request` 길이 |
| `job/JobServiceTest` | 202 · Location · 시작 실패면 `failed` · 본문을 계약대로 검사 · A7 인자 검사 · 남은 검토 수 · `include=points` |
| `job/JobRepositoryTest` · `job/PipelineStarterTest` | 저장 · 커서 · 시작 경로 |
| `job/JobResponseContractTest` (contract) | A5 · A6 · A7 응답을 계약 스키마로 |
| `RequestTypesContractTest` (contract) | 계약 예시 요청(A1~A4 포함)이 요청 record로 읽힘 |
| `DynamoDbIntegrationTest` (integration) | 조건부 생성 · 필터 뒤 커서 · 시작 실패 작업이 계약 모양 |
