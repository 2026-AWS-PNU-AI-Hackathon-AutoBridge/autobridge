# 검토 · 승인 · 산출물 (B1~B4)

AI가 읽은 포인트 중 확인이 필요한 것을 근거와 함께 보고(B1 · B2), 다 보면 관리자가 승인해(B3) 프로파일을 확정하고 현장 게이트웨이에 보낸다. 승인 뒤에는 BMS 연동 파일을 받는다(B4). 요청 · 응답 칸은 [api.md](../api.md#b-검토--승인), 파일 형식은 [artifacts.md](../artifacts.md).

## 용어

| 용어 | 뜻 |
|---|---|
| 확인 필요 포인트 | job_points의 `confidence = review` |
| 남은 검토(`reviewLeft`) | 확인 필요 포인트 중 `reviewStatus = pending`인 줄 수 |
| 확정 프로파일 | ai-api I4가 쓴 `profiles/{profileId}/v{n}/profile.json` (ProfileDoc) |
| 산출물 | B4가 주는 4종 — backend가 확정 프로파일로 만든 CSV 2(`points.csv` · `bacnet_objects.csv`) · PDF 1(`integration_spec.pdf`) + ai(I4)가 쓴 `profile.json` |

## 흐름

### B1 근거

작업 확인 → job_points 한 줄 → 쪽 그림 서명 주소.

- 그림 키: 저장된 `pageImageKey`, 없으면 `pages/{doc.docKey}/p{evidence.page}.png`.
- Excel 문서(`doc.docType = excel` 또는 파일 이름 `.xlsx · .xlsm · .xls · .csv`)는 그림을 찾지 않고 `pageImageUrl: null`, `sheet`에 근거 시트 이름(저장값, 없으면 `시트 {page}`)을 준다.
- PDF인데 그림이 S3에 없으면(`ListObjectsV2`로 확인) 404가 아니라 `pageImageUrl: null`.
- `aiRead` · `codeRead`는 AI가 표 줄 객체로 저장했으면 값이 있는 칸을 ` · `로 이어 글로 바꾼다.

### B2 검토

본문 검사 → 한 트랜잭션(`TransactWriteItems`)으로

1. job_points: `reviewStatus = pending AND confidence = review` 조건으로 `reviewStatus`(`ok` · `edited`) · `reviewNote` · `editedChanges`
2. jobs: `status = review` 조건으로 `updatedAt`

→ job_points를 다시 세어 `reviewLeft`를 jobs에 적고 돌려준다. 조건이 하나라도 실패하면 409.

### B3 승인 (관리자, 멱등 키)

```text
1 status = review 확인, job_points를 강한 읽기 COUNT로 다시 셈 → 1 이상이면 409 REVIEW_NOT_DONE
2 device.deviceId가 null이면 dev_ ULID를 조건부로 한 번 정하고 다시 읽음
3 ai-api I4 {jobId, approver = 세션 userId} → {profileId, profileVersion, s3Key, vendor, model}
4 s3Key의 ProfileDoc을 읽어 backend 산출물 3개(CSV 2 · PDF 1)를 profiles/{profileId}/v{n}/artifacts/에 (처음 한 번만)
5 autobridge_devices 등록 (처음이면 PutItem — site = 작업 device.site, 있으면 profileId · profileVersion · vendor · model만 UpdateItem)
6 IoT 끝점이 있으면 CreateThing autobridge-{deviceId} (이미 있으면 성공)
  config Shadow desired {profileId, profileVersion, s3Key, connection}
7 jobs review → approved (+ reviewLeft 0, siteChecks) 조건부 UpdateItem → 200
```

- config Shadow의 `connection`은 작업의 `connection`(A4에서 받은 현장 값), 없으면 ProfileDoc의 `connection`이다.
- `siteChecks`는 본문을 읽을 때 모양을 검사하고(`@Valid`, 틀리면 단계 1 전에 400) 단계 7과 같은 UpdateItem으로 저장한다.
- 설비의 `site`는 A4 요청의 `device.site`다. 이 값이 C1 · E3 목록의 GSI `bySite` 키이므로 A4가 빈 값을 400으로 막는다([jobs.md](jobs.md#규칙)).

### B4 산출물

작업이 `approved`인지 확인 → I4를 같은 jobId로 다시 불러 이 작업이 확정한 `profileId` · `profileVersion` · `s3Key`를 얻음 → 4개 키 서명(10분, `Content-Disposition: attachment; filename*=UTF-8''…`).

## 저장

| 저장소 | 쓰는 칸 | 조건 |
|---|---|---|
| `autobridge_job_points` | `reviewStatus` · `reviewNote` · `editedChanges` (B2) | `reviewStatus = pending AND confidence = review` |
| `autobridge_jobs` | `updatedAt` · `reviewLeft` (B2), `device.deviceId` (B3, 한 번) · `status` · `reviewLeft = 0` · `siteChecks` (B3) | `status = review`, deviceId는 없거나 NULL일 때만 |
| `autobridge_devices` | 처음: `deviceId · name · site · floor · vendor · model · transport · profileId · profileVersion · fromCache` / 다음: `profileId · profileVersion · vendor · model` | 처음만 `attribute_not_exists(deviceId)` |
| S3 | `profiles/{profileId}/v{n}/artifacts/*` 3개 (CSV 2 · PDF 1) | `If-None-Match: *` — 이미 있으면(412 · 409) 그대로 둠 |
| IoT | Thing `autobridge-{deviceId}`, Shadow `config` desired | — |

상태 전이는 `review → approved` 하나만 쓴다([data-model.md](../data-model.md#5-작업-상태-전이-autobridge_jobsstatus)). 중간에 실패하면 `review`로 남는다.

## 재시도 · 동시성

- 5xx면 멱등 항목을 지우므로 같은 키로 다시 보낼 수 있다. 단계 7 전에 실패했으면 1부터 다시 하고, 각 단계가 조건부이고 산출물은 이미 있으면 두므로 결과가 같다.
- 이미 `approved`인 작업에 다시 승인하면(다른 키 · 응답 저장 실패 뒤 같은 키) I4 첫 결과로 같은 `ApproveResult`를 만들어 준다. Thing · 설비 · 산출물은 늘거나 다시 쓰이지 않는다.
- 동시에 두 번 승인해도(승인자가 달라도) deviceId · 설비 · Thing · 산출물은 하나이고 둘 다 같은 결과를 받는다. PDF 승인 기록은 I4 확정 기록이라 어느 요청이 먼저 써도 같다.

## 실패

| 상황 | 응답 |
|---|---|
| 작업 · 포인트 없음 (B1 · B3 · B4) | 404 `NOT_FOUND` |
| B2 본문 틀림 · B3 `siteChecks` 틀림 | 400 `VALIDATION_FAILED` |
| B2 작업이 review 아님 · 이미 검토함 · 확인 필요가 아님 · 대상 없음 | 409 `CONFLICT` |
| B3 확인 필요가 남음 | 409 `REVIEW_NOT_DONE` (AI · 저장소에 쓰지 않음) |
| B3 review 아님 · `device` 없음, B4 approved 아님 | 409 `CONFLICT` |
| I4가 준 `VALIDATION_FAILED` · `REVIEW_NOT_DONE` · `CONFLICT` · `NOT_FOUND` Problem (예: I4 규칙 검사 실패 → 409 `CONFLICT`) | 같은 상태 · code ([ai-api 오류 규칙](../conventions.md#ai-api에서-넘어오는-오류)) |
| I4의 그 밖의 4xx · 5xx · 연결 실패 · 응답 칸 빠짐, 확정 프로파일 JSON을 읽을 수 없음 | 502 `UPSTREAM_AI_FAILED` |
| I4 22초 초과 | 504 `UPSTREAM_TIMEOUT` |
| S3 · DynamoDB · IoT 오류, PDF 그리기 실패 | 500 `INTERNAL` |

I4는 자동 재시도하지 않는다.

## 클래스

| 클래스 | 하는 일 |
|---|---|
| `review/ReviewController` · `review/ReviewService` | B1 · B2 |
| `approval/ApprovalController` | B3 경로 (`IdempotentRequests`로 감쌈, 관리자 검사는 `auth/SecurityConfig`) |
| `approval/ApprovalService` | B3 단계 1~7 |
| `artifact/ArtifactController` · `artifact/ArtifactService` | B4 — 승인 확인 → I4로 판 확인 → 4종 서명 |
| `artifact/ArtifactStore` | 산출물 3종 쓰기(처음 한 번) · 4종 서명 주소 |
| `artifact/export/PointsCsvWriter` · `BacnetCsvWriter` · `SpecPdfWriter` · `Csv` | 산출물 3종 만들기 |
| `ai/ProfileFinalizer` | I4 호출 (B3 · B4 공용) |
| `profile/ProfileStore` · `ProfileDoc` | 확정 프로파일 읽기 |
| `job/JobRepository` | `review` · `countReviewLeft` · `assignDeviceId` · `approve` · `allPoints` |
| `device/DeviceRepository` · `device/DeviceProvisioner` | 설비 `register`, Thing → config Shadow |

## 한도

- 서명 주소 10분. I4 읽기 22초(연결 2초).
- B4는 작업에 판을 적는 계약 칸이 없어 I4의 jobId 멱등에 기댄다. 그래서 B4마다 ai-api를 한 번 부른다.
- 승인 기록은 job_points를 `LastEvaluatedKey`가 없을 때까지 모든 페이지 읽는다. PDF 글꼴(약 2.5MB)은 그릴 때마다 읽고 쓴 글자만 넣는다.

## 시험

| 시험 | 확인하는 것 |
|---|---|
| `approval/ApprovalServiceTest` | 남은 검토가 있으면 AI를 부르지 않음 · review가 아니면 409 · 단계 순서와 S3 키 3개 · config Shadow · 이미 승인된 작업은 첫 결과 · `siteChecks` 검사 · 저장 · 이미 있는 Thing은 성공 · 산출물은 한 번만 · 둘째 페이지의 검토 메모가 PDF에 |
| `artifact/ArtifactServiceTest` | B4는 승인된 작업만 · 4종 서명 · 같은 설비를 v1 · v2로 승인한 두 작업이 각자 자기 판 파일 |
| `review/ReviewServiceTest` | B2 `edit`에 `changes` 없으면 쓰기 전에 400 · `ok` · `edited` 저장 · 본문 검사 · B1 키 규칙 · 그림 키를 만들 수 없으면 null · 표 줄 객체를 글로 · Excel은 그림 대신 시트 · 줄 |
| `artifact/export/ExportWritersTest` · `CsvTest` · `SpecPdfWriterTest` | points.csv BOM · 헤더 · 따옴표 · 수식 주입 막기, bacnet_objects.csv objectName · 주소 대체, PDF A4 · 7절 · 한글 추출 |
| `ai/AiApiClientTest` | I4 등 ai-api의 요청 · 상태 오류는 같은 code로, 그 밖은 502 |
| `review/ReviewResponseContractTest` (contract) | B1~B4 응답을 계약 스키마로 |
| `DynamoDbIntegrationTest` (integration) | 남은 검토 COUNT · deviceId 한 번 · 동시 승인 두 건 → 설비 1개 · 같은 결과 · 응답 저장 실패 뒤 같은 키 재시도가 첫 성공 결과 |
