# 공개 API 레퍼런스

backend가 화면(또는 다른 클라이언트)에 제공하는 API 33개다. 칸 단위 정의의 원본은 [`../contracts/openapi.public.json`](../contracts/openapi.public.json)이고, 예시는 [`../contracts/examples.json`](../contracts/examples.json)의 `public.<ID>`다. 이 문서는 계약 파일만 봐서는 알 수 없는 서버 동작(검사 · 오류 · 권한)을 함께 적는다.

먼저 읽을 것:

- 요청 형식 · 헤더 · 오류 모양 · 요청 수 제한 · 멱등 키 · 조회 주기: [conventions.md](conventions.md)
- 로그인 · 세션 · CSRF · 역할: [auth.md](auth.md)
- 내부 동작(흐름 · 저장 · 한계): [features/](features/)

## 표 읽는 법

- 경로는 모두 `/api`로 시작한다(예: `/api/v1/uploads`).
- **권한**: "로그인"은 로그인한 사용자면 누구나(admin · member), "관리자"는 admin만(member는 403 `FORBIDDEN`).
- **멱등**: ✓면 `Idempotency-Key`(UUID) 헤더가 필수다.
- **제한**: 요청 수 제한 대상. "쓰기"는 쓰기 한도, "AI"는 AI 한도 + 쓰기 한도.
- 모든 쓰기 요청(GET · HEAD · OPTIONS 밖)은 `X-XSRF-TOKEN` 헤더가 필요하다. 빠지면 403 `FORBIDDEN`([대처](conventions.md#403-forbidden-대처)).
- 모든 API는 로그인 전 401 `UNAUTHENTICATED`, 서버 오류 500 `INTERNAL`을 줄 수 있다. 쓰기 API(POST · PUT · PATCH · DELETE)는 제한 초과 429 `RATE_LIMITED`도 줄 수 있다(GET은 제한하지 않음). 아래 "오류"에는 그 밖의 것만 적는다.
- 400 `VALIDATION_FAILED`의 `detail`에는 틀린 칸 경로가 들어간다(예: `connection.pollMs is invalid`). 타입 · 범위 검사 규칙은 [conventions.md](conventions.md#요청-검사).
- "ai-api 오류"라고 적은 곳은 [ai-api에서 넘어오는 오류](conventions.md#ai-api에서-넘어오는-오류) 규칙을 따른다 — 일부 4xx(`VALIDATION_FAILED` · `REVIEW_NOT_DONE` · `CONFLICT` · `NOT_FOUND` · `DEVICE_OFFLINE`)는 같은 상태 · code로 넘어오고, 그 밖은 502 `UPSTREAM_AI_FAILED`, 시간 초과는 504 `UPSTREAM_TIMEOUT`이다.

## 한눈에 보기

| ID | 메서드 · 경로 | 하는 일 | 성공 | 권한 | 멱등 | 제한 |
|---|---|---|---|---|---|---|
| [A1](#a1-업로드-주소-받기) | `POST /v1/uploads` | 매뉴얼 · 음성을 올릴 주소 받기 | 200 `UploadTicket` | 로그인 | | 쓰기 |
| [A2](#a2-요청-이해) | `POST /v1/requests/interpret` | 요청 이해 + 문서 종류 판별 | 200 `Interpretation` | 로그인 | | AI |
| [A3](#a3-음성을-글자로) | `POST /v1/voice` | 음성을 글자로 | 200 `VoiceResult` | 로그인 | | AI |
| [A4](#a4-연동-작업-시작) | `POST /v1/jobs` | 연동 작업 시작 | 202 `Accepted` | 로그인 | ✓ | AI |
| [A5](#a5-작업-진행--결과) | `GET /v1/jobs/{jobId}` | 작업 진행 · 결과 | 200 `Job` | 로그인 | | |
| [A6](#a6-수리-기록) | `GET /v1/jobs/{jobId}/trace` | Agent 수리 기록 | 200 `Trace` | 로그인 | | |
| [A7](#a7-작업-목록) | `GET /v1/jobs` | 작업 목록 | 200 `JobList` | 로그인 | | |
| [B1](#b1-근거-원문) | `GET /v1/jobs/{jobId}/points/{pointId}/evidence` | 근거 원문 | 200 `Evidence` | 로그인 | | |
| [B2](#b2-검토-저장) | `POST /v1/jobs/{jobId}/review` | 포인트 확인 · 수정 | 200 `ReviewResult` | 로그인 | | 쓰기 |
| [B3](#b3-승인) | `POST /v1/jobs/{jobId}/approve` | 승인 → 현장 연결 | 200 `ApproveResult` | 관리자 | ✓ | 쓰기 |
| [B4](#b4-산출물) | `GET /v1/jobs/{jobId}/artifacts` | 산출물 4종 주소 | 200 `ArtifactList` | 로그인 | | |
| [C1](#c1-설비-목록) | `GET /v1/devices` | 설비 목록 | 200 `DeviceList` | 로그인 | | |
| [C2](#c2-최신-값) | `GET /v1/devices/{deviceId}/points` | 최신 값 | 200 `Reading` | 로그인 | | |
| [C3](#c3-그래프-기록) | `GET /v1/devices/{deviceId}/history` | 그래프 기록 | 200 `History` | 로그인 | | |
| [C4](#c4-가상-미터-조작) | `PUT /v1/twin/{deviceId}` | 가상 미터 조작 (시연용) | 200 `TwinState` | 로그인 | | 쓰기 |
| [C5](#c5-고장-시험) | `POST /v1/devices/{deviceId}/faults` | 고장 넣고 시험 | 202 `Accepted` | 로그인 | ✓ | AI |
| [C6](#c6-평면도-위치-저장) | `PUT /v1/devices/{deviceId}/location` | 평면도 위치 저장 | 200 `DeviceLocation` | 로그인 | | 쓰기 |
| [C7](#c7-가상-미터-상태) | `GET /v1/twin/{deviceId}` | 가상 미터 목표 · 지금 값 | 200 `TwinState` | 로그인 | | |
| [D1](#d1-시험-측정-숫자) | `GET /v1/tests/summary` | 시험 측정 숫자 | 200 `TestSummary` | 로그인 | | |
| [D2](#d2-정기-시험--agent-평가) | `GET /v1/tests/regression` | 정기 시험 · Agent 평가 | 200 `Regression` | 로그인 | | |
| [E1](#e1-agent에게-질문) | `POST /v1/chat` | Agent에게 질문 · 요청 | 202 `Accepted` | 로그인 | ✓ | AI |
| [E2](#e2-최근-진단) | `GET /v1/devices/{deviceId}/diagnosis` | 최근 진단 리포트 | 200 `Diagnosis` | 로그인 | | |
| [E3](#e3-제어-요청-목록) | `GET /v1/control-requests` | 제어 제안 · 결과 · 감사 기록 | 200 `ControlList` | 로그인 | | |
| [E4](#e4-제어-결정) | `POST /v1/control-requests/{requestId}/decision` | 승인 · 거절 · (시연) 승인 없이 실행 | 200 `DecisionResult` | 관리자 | ✓ | 쓰기 |
| [E5](#e5-알림) | `GET /v1/notifications` | 알림 | 200 `NotificationList` | 로그인 | | |
| [E6](#e6-새-진단-요청) | `POST /v1/devices/{deviceId}/diagnosis` | 새 진단 요청 | 202 `Accepted` | 로그인 | ✓ | AI |
| [E7](#e7-경보-확인) | `POST /v1/devices/{deviceId}/alarm-ack` | 경보 확인 | 200 `AlarmAckResult` | 로그인 | ✓ | 쓰기 |
| [F1](#f1-등록부) | `GET /v1/registry` | 등록부 | 200 `ProfileList` | 로그인 | | |
| [F2](#f2-프로파일-상세) | `GET /v1/registry/{profileId}` | 프로파일 상세 | 200 `ProfileDetail` | 로그인 | | |
| [F3](#f3-장치-자동-인식) | `POST /v1/devices/identify` | 장치 자동 인식 | 200 `IdentifyResult` | 로그인 | | 쓰기 |
| [F4](#f4-등록부-프로파일로-연결) | `POST /v1/devices` | 등록부 프로파일로 연결 | 201 `DeviceCreated` | 관리자 | ✓ | 쓰기 |
| [G1](auth.md#g1--g2) | `GET /v1/me` | 내 정보 · 로그인 상태 | 200 `Me` | 로그인 | | |
| [G2](auth.md#g1--g2) | `POST /v1/auth/logout` | 로그아웃 | 204 | 로그인 | | 쓰기 |

---

## A. 연동 작업

동작 설명: [features/jobs.md](features/jobs.md)

### A1 업로드 주소 받기

`POST /api/v1/uploads` — 매뉴얼(PDF · XLSX · CSV)이나 음성(WEBM)을 S3에 바로 올릴 미리 서명 PUT 주소를 준다.

| 요청 칸 | 규칙 |
|---|---|
| `fileName` | 1~255자 |
| `contentType` | `application/pdf` · `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` · `text/csv` · `audio/webm` |
| `size` | 1 ~ 31,457,280 (30MB) 바이트 |

```json
// 요청
{"fileName": "[GIMAC1000] Modbus Map_KO_V4.4.pdf", "contentType": "application/pdf", "size": 1843200}
// 응답 200
{
  "docKey": "doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X",
  "uploadUrl": "https://<bucket>.s3.ap-northeast-2.amazonaws.com/uploads/doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X/source.pdf?X-Amz-...",
  "method": "PUT",
  "headers": {"Content-Type": "application/pdf"},
  "expiresAt": "2026-11-21T05:10:00Z"
}
```

- 주소는 10분 유효하다. 클라이언트는 `uploadUrl`에 `PUT`으로 파일을 보내고, `headers`의 `Content-Type`을 그대로 붙인다. 서명에 Content-Type과 크기가 들어 있어 다른 값이면 S3가 거절한다.
- 객체 키: `uploads/{docKey}/source.{pdf|xlsx|csv|webm}`.
- 오류: 400 `VALIDATION_FAILED`(칸 규칙 위반).

### A2 요청 이해

`POST /api/v1/requests/interpret` — 자연어 요청과 올린 문서를 ai-api(I1)에 넘겨 원하는 포인트 · 추천 포인트 · 확인 질문 · 통신 기본값을 받는다.

| 요청 칸 | 규칙 |
|---|---|
| `request` | 글자, 2000자 이하 (필수) |
| `docKey` | `doc_` + ULID. A1로 올린 PDF · XLSX · CSV가 있어야 함 |

```json
// 요청
{"docKey": "doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X", "request": "3층 분전반 전력미터의 전압, 전류, 순시 전력, 누적 전력량을 BMS에 연결해 줘."}
// 응답 200 (일부)
{
  "docType": "text_pdf",
  "pages": 21,
  "tableRows": 332,
  "wanted": [{"pointId": "volt_avg", "labelKo": "평균 전압", "unit": "V"}],
  "recommended": [{"pointId": "pf_total", "labelKo": "역률", "unit": null}],
  "question": {"questionId": "q_volt_kind", "text": "\"전압\"은 평균 상전압(30001)인가요, 선간전압(30017~)인가요?",
               "options": [{"value": "volt_avg", "label": "평균 상전압"}, {"value": "volt_ll", "label": "선간전압 3개"}]},
  "defaults": {"baud": 38400, "parity": "none", "slaveId": 1, "evidence": {"page": 1, "row": null, "text": "통신 기본값"}},
  "targetBmsHint": null,
  "questions": [{"questionId": "q_volt_kind", "text": "…", "options": []}],
  "candidatePoints": [{"pointId": "volt_avg", "labelKo": "평균 전압", "unit": "V", "recommended": true}]
}
```

- 응답은 ai-api 응답 그대로다. `questions[0]`은 `question`과 같다.
- 계약상 `docKey`는 null을 허용하지만 backend는 올린 문서가 있어야 처리한다(없거나 형식이 틀리면 400).
- 오류: 400 `VALIDATION_FAILED`(`request` 없음 · 2000자 초과 · `docKey` 형식 · 파일 30MB 초과), 404 `NOT_FOUND`(올린 파일 없음), ai-api 오류(I1, 읽기 22초).

### A3 음성을 글자로

`POST /api/v1/voice` — A1로 올린 WEBM을 ai-api(I2)로 받아쓴다.

```json
// 요청
{"audioKey": "doc_01JD3Q9A1B2C3D4E5F6G7H8J9K"}
// 응답 200
{"text": "3층 분전반 미터 전압이랑 전류 연결해 줘"}
```

- `audioKey`는 A1이 준 `docKey`(`contentType: audio/webm`으로 올린 것)다.
- 오류: 400(키 형식 · 30MB 초과), 404(올린 WEBM 없음), ai-api 오류(I2, 읽기 22초).

### A4 연동 작업 시작

`POST /api/v1/jobs` — 연동 작업(type `integration`)을 만들고 파이프라인을 시작한다. 멱등 키 필수.

| 요청 칸 | 규칙 |
|---|---|
| `docKey` | 올린 PDF · XLSX · CSV가 있어야 함 |
| `request` | 비어 있지 않은 글자, 2000자 이하 |
| `device` | 객체 `{name, site, floor, deviceId, vendor?, model?}`. `name` · `floor`는 글자(null 불가), `vendor` · `model`은 100자 이하. **`site`는 승인 · 연결된 설비의 사이트가 된다**(설비 목록 C1 · 제어 목록 E3이 읽는 GSI `bySite`의 키). 화면은 설정 사이트(기본 `main`)를 보낸다. 빈 값이면 400 (`device.site must not be blank`). 작업 자체의 사이트(A7 목록)는 서버 설정값 |
| `connection` | 8칸 `transport · host · port · slaveId · baud · parity · deviceInstance · pollMs` 모두 있어야 함 ([접속 칸 규칙](#접속-칸-connection-규칙)) |
| `wanted` | 표준 포인트 ID 글자 목록 또는 null |
| `targetBms` · `answers` · `mode` · `source` | 그대로 저장. `answers[].questionId`는 `q_volt_kind` · `q_target_bms` · `q_energy_dir` |

```json
// 요청
{
  "docKey": "doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X",
  "request": "전압, 전류, 순시 전력, 누적 전력량 연결해 줘",
  "wanted": ["volt_avg", "curr_avg", "power_active_total", "energy_active_import"],
  "targetBms": "c",
  "device": {"name": "PM-01", "site": "main", "floor": "3F", "deviceId": null},
  "connection": {"transport": "modbus_tcp", "host": "10.0.3.21", "port": 5020, "slaveId": 1,
                 "baud": null, "parity": null, "deviceInstance": null, "pollMs": 1000},
  "answers": [{"questionId": "q_volt_kind", "value": "volt_avg"}],
  "mode": "fresh",
  "source": "web"
}
// 응답 202 (Location: /api/v1/jobs/job_01JD3R0A2B3C4D5E6F7G8H9J0K)
{"jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K", "status": "queued"}
```

- 진행은 [A5](#a5-작업-진행--결과)로 2초마다 본다.
- 오류: 400(칸 규칙 · 멱등 키), 404(올린 파일 없음), 409 `IDEMPOTENCY_CONFLICT` · `CONFLICT`(같은 키 처리 중), 502 · 504(파이프라인 시작 실패 — 운영 Step Functions 실패는 502 `UPSTREAM_AI_FAILED`, 로컬 I7은 ai-api 오류 규칙이고 3초를 넘으면 504 `UPSTREAM_TIMEOUT`. 작업은 `failed`로 남고 `error`에 502 `UPSTREAM_AI_FAILED` Problem).

### A5 작업 진행 · 결과

`GET /api/v1/jobs/{jobId}?include=points`

| 파라미터 | 설명 |
|---|---|
| `include` | `points`면 `points`에 모든 포인트(job_points 전체). 아니면 빈 목록 |

```json
// 응답 200 (일부)
{
  "jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K",
  "type": "integration",
  "status": "repairing",
  "step": "repair",
  "progress": {"done": 6, "total": 6},
  "device": {"name": "PM-01", "site": "main", "floor": "3F", "deviceId": null},
  "doc": {"docKey": "doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X", "fileName": "source.pdf", "docType": "text_pdf"},
  "mode": "fresh", "fromCache": false, "source": "web",
  "createdAt": "2026-11-21T05:00:00Z", "updatedAt": "2026-11-21T05:01:14Z",
  "elapsedS": 74.2, "tokens": {"input": 41200, "output": 18000}, "costUsd": 0.2104,
  "repair": {"attempt": 1, "max": 3, "state": "running"},
  "reviewLeft": 3,
  "conflicts": [{"text": "통신 속도 19600 vs 19200", "pages": [7, 12]}],
  "logs": [{"ts": "2026-11-21T05:01:14Z", "step": "twin_test", "level": "warn", "message": "가상 시험 실패 — 범위 검사 4건"}],
  "points": [],
  "result": null,
  "error": null,
  "executionId": "arn:aws:states:…:execution:autobridge-pipeline:job_01JD3R0A2B3C4D5E6F7G8H9J0K",
  "siteChecks": null
}
```

| 칸 | 서버 동작 |
|---|---|
| `status` | `queued` · `running` · `repairing` · `review` · `approved` · `done` · `failed` · `needs_human` ([data-model.md](data-model.md#5-작업-상태-전이-autobridge_jobsstatus)) |
| `step` | 파이프라인 단계. 대기 중이면 null |
| `doc.fileName` | 저장된 원본 이름 `source.{확장자}` |
| `reviewLeft` | `status = review`면 job_points에서 다시 센 확인 필요 개수 |
| `logs` | `autobridge_job_logs` 최근 50줄(오래된 순) |
| `error` | 파이프라인 실패 `{code, message}`, 시작 실패는 Problem 칸(`code` · `title` · `detail` …). 읽을 수 없는 문서는 `code: "UnreadableDocumentError"`와 안내 `message` |
| `result` | 결과가 없으면 null. 모양은 작업 `type`으로 가른다(계약 1.8.0 `Job.result`의 `anyOf`): `integration` · `fault_test` = `TwinTestResult` `{summary, passed, total, failed}`, `chat` · `diagnosis` = `ChatResult`. 결과 안에 종류 칸이 없으므로 `type`을 보고 고른다 |
| `device` · `doc` | 필요한 칸이 다 있을 때만 객체, 아니면 null |
| 그 밖의 칸 | 파이프라인이 아직 쓰지 않았거나 저장 항목의 칸이 null이면 계약 기본값을 준다(`mode` `fresh` · `source` `web` · `tokens` 0 · `progress {done 0, total 6}` · `repair {attempt 0, max 3, state idle}` 등). 저장용 칸(`site` · `ttl` 등)은 보내지 않는다 |

- 오류: 404(작업 없음).

### A6 수리 기록

`GET /api/v1/jobs/{jobId}/trace` — 수리 Agent의 시도별 기록.

```json
{
  "jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K",
  "attempts": [{
    "attempt": 1,
    "failure": "범위 검사 실패 4건: 모든 float32 값이 허용 범위 밖",
    "spans": [
      {"seq": 1, "tool": "run_twin_test", "kind": "test", "startMs": 0, "durMs": 3100, "tokens": 0, "summary": "24항목 중 4 실패", "result": "fail"},
      {"seq": 3, "tool": "patch_profile", "kind": "tool", "startMs": 9900, "durMs": 400, "tokens": 0, "summary": "word_order 변경", "result": null}
    ],
    "evidence": {"page": 7, "row": null, "text": "41022 Ethernet SWAP 설정 (기본 On)"},
    "patch": {"path": "points[*].source.word_order", "before": "ABCD", "after": "CDAB"},
    "retest": {"passed": 24, "total": 24}
  }],
  "traceUrl": null
}
```

- `autobridge_traces`의 모든 줄을 `attempt`별로 묶는다. `evidence` · `patch`는 받아들인 patch 줄, `retest`는 고친 뒤 재시험 줄에서 온다(첫 시험 줄은 `retest`로 쓰지 않음). `traceUrl`은 늘 null.
- 오류: 404(작업 없음).

### A7 작업 목록

`GET /api/v1/jobs?limit=20&cursor=&status=&type=`

| 파라미터 | 규칙 |
|---|---|
| `limit` | 1~100, 기본 20 |
| `cursor` | 앞 응답의 `nextCursor` |
| `status` | `queued` · `running` · `repairing` · `review` · `approved` · `done` · `failed` · `needs_human` |
| `type` | `integration` · `fault_test` · `chat` · `diagnosis` |

```json
{
  "items": [{
    "jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K", "type": "integration", "status": "review",
    "deviceName": "PM-01", "progress": {"done": 6, "total": 6}, "source": "web",
    "updatedAt": "2026-11-21T05:01:30Z", "createdAt": "2026-11-21T05:00:00Z",
    "stage": "finish", "tokens": {"input": 41200, "output": 18000}, "costUsd": 0.2104
  }],
  "nextCursor": null
}
```

- 서버 설정 사이트의 작업을 최신순(jobId = ULID 내림차순)으로 준다.
- `status` · `type`은 읽은 뒤 거르는 조건이라 한 쪽의 `items`가 `limit`보다 적거나 비어 있어도 `nextCursor`가 있을 수 있다. `nextCursor`가 null이 될 때까지 이어 읽는다.
- `stage`는 A5의 `step`과 같다.
- 오류: 400(`limit` · `status` · `type` · `cursor`가 틀림).

---

## B. 검토 · 승인

동작 설명: [features/review-approval.md](features/review-approval.md)

### B1 근거 원문

`GET /api/v1/jobs/{jobId}/points/{pointId}/evidence`

```json
{
  "pointId": "energy_active_import",
  "page": 1,
  "row": 36,
  "text": "30033 32 4 순방향유효전력량 … Wh F004 R O 전력량 Read 시 Giga 카운터 값(30531)을 합산 필요",
  "pageImageUrl": "https://<bucket>.s3.ap-northeast-2.amazonaws.com/pages/doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X/p1.png?X-Amz-...",
  "sheet": null,
  "aiRead": "30033 + 30531 (Giga)",
  "codeRead": "30033 · 비고 열",
  "textractRead": null
}
```

| 칸 | 서버 동작 |
|---|---|
| `pageImageUrl` | 쪽 그림의 10분 미리 서명 GET 주소. 키는 저장된 `pageImageKey`, 없으면 `pages/{docKey}/p{page}.png`. Excel 문서이거나 그림이 S3에 없으면 null |
| `sheet` | Excel 근거 시트 이름(저장값, 없으면 `시트 {page}`). PDF는 null. Excel이면 `page`는 시트 번호, `row`는 Excel 줄 번호 |
| `aiRead` · `codeRead` | 글자면 그대로, 표 줄 객체면 값이 있는 칸(`register · address · byte · name · range · unit · format · access · swap · note`)을 ` · `로 이은 글, 없으면 빈 글 |

- Excel 문서 판단: 작업 `doc.docType = excel` 또는 파일 이름이 `.xlsx` · `.xlsm` · `.xls` · `.csv`.
- 오류: 404(작업 · 포인트 없음).

### B2 검토 저장

`POST /api/v1/jobs/{jobId}/review` — 확인 필요 포인트 하나를 확인(`ok`) 또는 수정(`edit`)으로 표시한다.

| 요청 칸 | 규칙 |
|---|---|
| `pointId` | 비어 있지 않은 글자 |
| `decision` | `ok` · `edit` |
| `changes` | ReviewChanges(`unit` · `scale` · `wordOrder` · `choice`, 모두 선택 · null이면 그대로). `edit`이면 비어 있지 않은 객체. 그대로 `editedChanges`에 저장 |
| `note` | 글자 또는 null |

```json
// 요청
{"pointId": "energy_active_import", "decision": "ok", "changes": null, "note": "Giga 곱셈값은 현장 확인"}
// 응답 200
{"reviewLeft": 2}
```

- 저장 값: `reviewStatus`(`ok` · `edited`) · `reviewNote` · `editedChanges`. 응답의 `reviewLeft`는 job_points를 다시 센 값이다.
- 오류: 400(칸 규칙), 409 `CONFLICT`(작업이 `review`가 아님 · 이미 검토한 포인트 · 확인 필요가 아닌 포인트 · 작업이나 포인트가 없음).

### B3 승인

`POST /api/v1/jobs/{jobId}/approve` — **관리자만**, 멱등 키 필수. 남은 검토가 없을 때 프로파일을 확정(I4)하고 산출물 · 설비 · IoT Thing · config Shadow를 만든 뒤 작업을 `approved`로 바꾼다.

| 요청 칸 | 규칙 |
|---|---|
| `siteChecks` | 선택. null이거나 50개 이하의 `{id: 비어 있지 않은 글자, label: 글자, checked: 참/거짓}` 목록. 작업에 저장되어 A5에 보인다 |

```json
// 요청
{"siteChecks": [
  {"id": "swap", "label": "두 칸 순서(SWAP) 실제 설정", "checked": true},
  {"id": "ct_pt", "label": "CT·PT 비율 반영 여부", "checked": false}
]}
// 응답 200
{"deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K", "profileId": "prof_lselectric_gimac1000", "profileVersion": 1}
```

- 이미 `approved`인 작업에 다시 보내면(다른 키여도) 단계를 다시 하지 않고 같은 결과를 준다.
- 만든 설비의 `site`는 A4에서 받은 `device.site`다.
- 오류: 400(`siteChecks` 모양), 403 `FORBIDDEN`(member), 404(작업 없음), 409 `REVIEW_NOT_DONE`(확인 필요가 남음), 409 `CONFLICT`(작업이 `review`가 아님 · 작업에 `device`가 없음), ai-api 오류(I4, 읽기 22초 — 예: I4 규칙 검사 실패는 409 `CONFLICT`로 넘어옴), 502 `UPSTREAM_AI_FAILED`(I4 응답 칸 빠짐 · 확정 프로파일을 읽을 수 없음), 500(S3 · DynamoDB · IoT · PDF 실패 — 같은 키로 다시 보내면 이어서 처리).

### B4 산출물

`GET /api/v1/jobs/{jobId}/artifacts` — 이 작업이 확정한 판의 산출물 4종(backend가 쓰는 CSV 2 · PDF 1 + ai가 쓰는 `profile.json`) 내려받기 주소(10분).

```json
{"items": [
  {"kind": "profile_json", "fileName": "profile.json", "url": "https://…/profile.json?X-Amz-…"},
  {"kind": "points_csv", "fileName": "points.csv", "url": "https://…/points.csv?X-Amz-…"},
  {"kind": "bacnet_csv", "fileName": "bacnet_objects.csv", "url": "https://…/bacnet_objects.csv?X-Amz-…"},
  {"kind": "integration_spec_pdf", "fileName": "연동설정서_PM-01.pdf", "url": "https://…/integration_spec.pdf?X-Amz-…"}
]}
```

- 파일 형식: [artifacts.md](artifacts.md).
- 판은 I4를 같은 jobId로 다시 불러 얻는다(I4는 같은 jobId면 첫 결과). 같은 설비를 나중에 다른 판으로 승인해도 앞 작업은 자기 판 파일을 받는다.
- 오류: 404(작업 없음), 409 `CONFLICT`(작업이 `approved`가 아님), ai-api 오류(I4, 읽기 22초), 502 `UPSTREAM_AI_FAILED`(I4 응답 칸 빠짐).

---

## C. 설비 · 가상 미터

동작 설명: [features/devices.md](features/devices.md)

### C1 설비 목록

`GET /api/v1/devices?site=main` — `site`를 빼면 서버 설정 사이트.

```json
{"items": [{
  "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K", "name": "PM-01", "site": "main", "floor": "3F",
  "vendor": "LS ELECTRIC", "model": "GIMAC1000", "transport": "modbus_tcp",
  "profileId": "prof_lselectric_gimac1000", "profileVersion": 1,
  "status": "online", "lastSeen": "2026-11-21T05:03:01Z",
  "latest": {"volt": 220.9, "ts": "2026-11-21T05:03:01Z"},
  "fromCache": false,
  "location": {"floor": "3F", "x": 0.42, "y": 0.61},
  "alarmAck": {"by": "usr_01JD3P0A2B3C4D5E6F7G8H9J0K", "at": "2026-11-21T05:25:00Z", "note": "현장 확인 중"}
}]}
```

| `status` | 조건 (위에서부터 먼저 맞는 것) |
|---|---|
| `offline` | telemetry가 없거나 마지막 수신(`lastSeen`)이 15초 넘음 |
| `alarm` | 마지막 telemetry의 경보 비트(`alarms.pf · freq · thd`) 중 하나가 켜짐 |
| `delayed` | 마지막 수신이 5초 넘음 |
| `online` | 그 밖 |

- 측정 전 설비는 `status: offline`, `lastSeen` · `latest`는 null. `location` · `alarmAck`가 없으면 null.
- 서버 설정 사이트(`AUTOBRIDGE_SITE`)와 다른 `site`로 승인 · 연결된 설비는 `site`를 빼고 부르면 보이지 않는다.

### C2 최신 값

`GET /api/v1/devices/{deviceId}/points` — 마지막 telemetry 한 건.

```json
{"deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K", "ts": "2026-11-21T05:03:01Z", "volt": 220.9, "curr": 12.9,
 "powerKw": 2.71, "energyKwh": 1285.0, "pf": 0.95, "freqHz": 60.0,
 "alarms": {"pf": false, "freq": false, "thd": false}, "status": "ok"}
```

- 계약 칸만 보낸다. 저장 전용 칸 `ttl` · `tsMs` 등은 뺀다.
- 오류: 404(설비 없음 · telemetry 없음).

### C3 그래프 기록

`GET /api/v1/devices/{deviceId}/history?point=volt&range=30s`

| 파라미터 | 값 |
|---|---|
| `point` (필수) | `volt`(V) · `curr`(A) · `power_kw`(kW) · `energy_kwh`(kWh) · `pf`(단위 빈 글) |
| `range` (필수) | `30s`(원래 값) · `30m`(10초 평균) · `24h`(1분 평균) |

```json
{"deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K", "point": "volt", "unit": "V", "range": "30s",
 "series": [[1763701371000, 220.8], [1763701372000, 220.9], [1763701373000, 221.0]]}
```

- 점은 `[epochMs, 값]`. 평균 구간의 시각은 구간 시작, 값은 소수 4자리 반올림.
- `24h`는 같은 설비 · 포인트 결과를 30초 동안 다시 쓴다.
- 오류: 400(`point` · `range` 틀림), 404(설비 없음).

### C4 가상 미터 조작

`PUT /api/v1/twin/{deviceId}` — 시연용. 가상 미터(설정 `AUTOBRIDGE_METER_DEVICES`에 있는 설비)의 twin Shadow desired를 쓴다.

| 요청 칸 | 규칙 | 없거나 null일 때 |
|---|---|---|
| `volt` | 유한한 수(음수 포함) | 앞 desired 전압 → 없으면 지금 계측 전압(twin reported, 없으면 최신 telemetry) |
| `alarmBits` | 0~65535 정수 (30527번 칸 전체, 비트 3 = pf · 4 = freq · 6 = thd) | 앞 desired 값 |
| `rampMs` | 0~600000 정수 (목표까지 서서히) | 0 |
| `comm` | `normal` · `no_response` · `no_data` | 앞 desired 값 (없으면 `normal`) |
| `reset` | 참/거짓. 참이면 전압 = `reported.baseVolt`, 비트 0, `comm` = `normal` | — |

```json
// 요청
{"volt": 230.0, "alarmBits": 8, "rampMs": 5000}
// 응답 200
{
  "desired": {"volt": 230.0, "alarms": {"pf": true, "freq": false, "thd": false}, "alarmBits": 8, "rampMs": 5000, "comm": "normal"},
  "reported": {"volt": 224.6, "alarms": {"pf": true, "freq": false, "thd": false}, "alarmBits": 8,
               "baseVolt": 220.9, "appliedAt": "2026-11-21T05:10:03Z", "comm": "normal"}
}
```

- desired는 다섯 칸(`volt · alarms · alarmBits · rampMs · comm`)을 항상 함께 쓴다. `alarms`는 `alarmBits`에서 만든다.
- `no_response`: 가상 미터가 게이트웨이 읽기 한도보다 늦게 답한다 → telemetry가 끊겨 C1이 `offline`. `no_data`: 측정 칸을 모두 0으로 답한다.
- `reported`는 계측이 없으면 null.
- 오류: 400(칸 규칙), 404(설비 없음), 409 `CONFLICT`(가상 미터가 아님 · 쓸 전압이 없음 · `reset`인데 `baseVolt`가 아직 없음), 500(Shadow 호출 실패).

### C5 고장 시험

`POST /api/v1/devices/{deviceId}/faults` — 멱등 키 필수. 설비의 확정 프로파일 사본에 고장을 넣고 가상 시험 · 수리 흐름(type `fault_test`)을 시작한다.

```json
// 요청
{"type": "word_swap"}
// 응답 202 (Location: /api/v1/jobs/job_01JD3T0A2B3C4D5E6F7G8H9J0K)
{"jobId": "job_01JD3T0A2B3C4D5E6F7G8H9J0K", "status": "queued"}
```

- `type`: `word_swap` · `address_shift` · `scale` · `giga_missing` · `type_mismatch`.
- 오류: 404(설비 없음), 400(`type` 틀림), 409 `CONFLICT`(설비에 확정 프로파일이 없음 · 프로파일 파일이 없음), 502 · 504(파이프라인 시작 실패 — A4와 같음, 작업은 `failed`).

### C6 평면도 위치 저장

`PUT /api/v1/devices/{deviceId}/location`

```json
// 요청
{"floor": "3F", "x": 0.42, "y": 0.61}
// 응답 200
{"deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K", "location": {"floor": "3F", "x": 0.42, "y": 0.61}}
```

- `floor`는 비어 있지 않은 글자, `x` · `y`는 0~1 비율. 같은 값으로 다시 보내도 결과가 같다(덮어씀).
- 오류: 400(칸 규칙), 404(설비 없음).

### C7 가상 미터 상태

`GET /api/v1/twin/{deviceId}` — C4와 같은 `TwinState`.

- desired가 없으면 지금 값(twin reported, 없으면 최신 telemetry)을 desired로 보여 준다.
- 오류: 404(설비 없음), 409(가상 미터가 아님 · desired도 계측도 없음).

---

## D. 시험 결과

동작 설명: [features/tests.md](features/tests.md)

### D1 시험 측정 숫자

`GET /api/v1/tests/summary?scope=all` — `scope`는 `all`(기본) 또는 jobId.

```json
{
  "scope": "all", "measured": false,
  "accuracy": {"value": null, "rows": 60, "cells": 420},
  "confidentErrors": null,
  "detection": {"caught": 0, "total": 5, "matrix": []},
  "tests": {"passed": 0, "total": 24},
  "onoff": [], "scenarios": [], "models": [],
  "heatmap": {"rows": [], "cols": ["번호", "명령", "칸", "형식", "배율", "단위", "이름"], "wrong": []},
  "series": null,
  "reports": [{"jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K", "deviceName": "PM-01", "result": "pass",
               "checkedAt": "2026-11-21T05:01:30Z", "evidenceUrl": null}]
}
```

- 아직 측정하지 않았으면 위의 기본값(`measured: false`)을 준다. 저장된 칸만 덮어쓴다.
- `reports`: 시험 보고서 최근 순 50개(scope가 jobId면 그 작업 것만).
- 오류: 400(`scope`가 `all`도 `job_` + ULID도 아님).

### D2 정기 시험 · Agent 평가

`GET /api/v1/tests/regression?range=24h` — `range`는 `24h`(기본) · `7d`.

```json
{"runs": [{"ts": "2026-11-21T06:00:00Z", "passRate": 1.0, "failed": []}],
 "evalScores": [{"ts": "2026-11-21T06:00:00Z", "score": 0.9}]}
```

- 기간 안의 줄을 오래된 순으로, `passRate`가 있으면 `runs`, `score`가 있으면 `evalScores`.
- 오류: 400(`range` 틀림).

---

## E. Agent · 진단 · 제어

동작 설명: [features/agent-control.md](features/agent-control.md)

### E1 Agent에게 질문

`POST /api/v1/chat` — 멱등 키 필수. chat 작업을 만들고 ai-api(I3)에 넘긴다. 답은 A5의 `result`(`ChatResult` 모양 — [A5 `result`](#a5-작업-진행--결과))로 본다.

| 요청 칸 | 규칙 |
|---|---|
| `prompt` | 비어 있지 않은 글자, 2000자 이하 |
| `jobId` | 대화가 가리키는 작업(문맥) 또는 null |
| `deviceId` | 대상 설비 또는 null |
| `screen` | 질문한 화면 이름 (글자 또는 null) |

```json
// 요청
{"prompt": "B상 전류는 왜 빠졌어?", "jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K", "deviceId": null, "screen": "review"}
// 응답 202 (Location: /api/v1/jobs/job_01JD3U0A2B3C4D5E6F7G8H9J0K)
{"jobId": "job_01JD3U0A2B3C4D5E6F7G8H9J0K", "status": "queued"}
```

- 오류: 400(`prompt`), ai-api 오류(I3 시작 실패 · 3초 초과 — 작업은 `failed`).

### E2 최근 진단

`GET /api/v1/devices/{deviceId}/diagnosis`

```json
{
  "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
  "createdAt": "2026-11-21T05:20:00Z",
  "alarms": {"pf": true, "freq": false, "thd": false},
  "finding": "역률이 30분 동안 0.96에서 0.82로 떨어졌고 장비가 역률 경보(30527번 3번 비트)를 켰습니다.",
  "chartUrl": null,
  "evidence": [{"page": 13, "row": null, "text": "Status Flag bit3 역률"}],
  "suggestedRequestId": null,
  "causes": ["유도성 부하(전동기 · 조명 안정기)가 늘어 무효전력이 커짐"],
  "recommendations": [
    {"action": "월 점검 뒤 최대 수요전력 기록 초기화", "reason": "기록 초기화는 누적 전력량에 영향 없음",
     "controlRequestId": "cr_01JD3V0A2B3C4D5E6F7G8H9J0K"}
  ]
}
```

- `chartUrl`: 진단 차트 이미지가 있으면 10분 미리 서명 주소, 없으면 null.
- `causes` · `recommendations`가 없는 예전 리포트는 빈 목록.
- 계약 칸만 보낸다(저장용 `chartKey` · `ttl` 등은 빠짐).
- 오류: 404(설비 없음 · 진단 기록 없음).

### E3 제어 요청 목록

`GET /api/v1/control-requests?deviceId=&status=`

| 파라미터 | 설명 |
|---|---|
| `deviceId` | 있으면 그 설비, 없으면 서버 설정 사이트의 모든 설비 |
| `status` | `pending` · `approved` · `rejected` · `executing` · `done` · `failed` — 결과 확인(아래) 뒤의 상태로 거른다 |

```json
{
  "items": [{
    "requestId": "cr_01JD3V0A2B3C4D5E6F7G8H9J0K",
    "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
    "command": {"name": "MAX DEMAND W RESET", "register": 1101, "address": 1100, "fc": 5, "value": 65280},
    "reason": "엔지니어 요청: 월 점검 후 최대 수요전력 초기화",
    "evidence": {"page": 1, "row": 16, "text": "1101 1100 2 MAX DEMAND W RESET - - F001 W -"},
    "impact": "최대 수요전력 기록만 0. 누적 전력량은 그대로",
    "risk": "low", "status": "pending", "proposedBy": "ops-agent",
    "decidedBy": null, "readback": null,
    "createdAt": "2026-11-21T05:30:00Z", "updatedAt": "2026-11-21T05:30:00Z",
    "audit": [{"ts": "2026-11-21T05:30:00Z", "actor": "ops-agent", "action": "proposed", "detail": null}],
    "expiresAt": "2026-11-21T06:00:00Z", "deviceName": "PM-01", "floor": "3F", "version": 1
  }],
  "blocked": [{"command": "Wh RESET", "reason": "누적 전력량을 지우는 위험 명령", "requestedAt": "2026-11-21T05:29:50Z"}]
}
```

- 최근 50개(최신순). `executing`인 요청은 command Shadow reported를 먼저 확인해 `done` · `failed`로 바꾼 뒤 돌려준다([features/agent-control.md](features/agent-control.md)).
- `expiresAt`: `pending`만 `createdAt + 30분`(표시용, 서버가 막지 않음), 그 밖은 null. `version`: 상태가 바뀐 횟수 + 1.
- `audit[].detail`: E4의 `note`, 또는 게이트웨이가 다시 읽은 값의 JSON 글(예: `readback_ok`의 `{"maxDemandW":0}`).
- `blocked`: 사이트의 차단된 요청 최근 50건.

### E4 제어 결정

`POST /api/v1/control-requests/{requestId}/decision` — **관리자만**, 멱등 키 필수.

| 요청 칸 | 규칙 |
|---|---|
| `decision` | `approve` · `reject` · `execute`(시연: 승인 없이 실행 시도) |
| `note` | 500자 이하 또는 null. 감사 기록 `detail`에 남는다 |

```json
// 요청
{"decision": "approve", "note": "월 점검 일정과 맞춤"}
// 응답 200 — 승인은 command Shadow에 명령을 쓴 뒤 executing
{"accepted": true, "status": "executing"}
// 응답 200 — 거절
{"accepted": true, "status": "rejected"}
```

| decision | 결과 |
|---|---|
| `approve` | 가상 미터 · 통신 · 허용 목록 재검사 → `pending` → `approved` → command Shadow desired → `executing` |
| `reject` | `pending` → `rejected` |
| `execute` | `pending`이면 상태를 바꾸지 않고 감사 기록 `denied_without_approval`을 남긴 뒤 403 `NOT_APPROVED` |

- 승인 · 거절이 끝나면 알림(`control_approved` · `control_rejected`) 1건을 남긴다(알림 실패는 결정에 영향 없음).
- 오류: 400(`decision` · `note`), 403 `FORBIDDEN`(member), 403 `NOT_APPROVED`(`execute`), 403 `COMMAND_NOT_ALLOWED`(가상 미터가 아님 · 허용 목록 밖 · 차단 명령 · 확정 프로파일 없음), 404(요청 · 설비 없음), 409 `DEVICE_OFFLINE`(마지막 telemetry가 15초 넘음), 409 `CONFLICT`(끝난 요청 · 같은 설비의 다른 명령이 진행 중 · 동시 결정에서 짐 · 멈춘 승인을 30초 안에 다시 시도), 500(Shadow 쓰기 실패 — 요청은 `approved`에 남고 30초 뒤 다시 승인하면 이어 간다).

### E5 알림

`GET /api/v1/notifications` — 서버 설정 사이트의 최근 알림 50건(최신순).

```json
{"items": [{
  "notificationId": "ntf_01JD3W0A2B3C4D5E6F7G8H9J0K", "ts": "2026-11-21T05:20:00Z", "type": "alarm",
  "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K", "jobId": null,
  "title": "BMS / 3F / PM-01 · 역률 경보", "body": "역률 0.89 (기준 0.90)", "linkScreen": "control"
}]}
```

| `type` | 쓰는 쪽 |
|---|---|
| `alarm` | AI (경보 처리) |
| `approval` | AI (운영 Agent가 제어 제안) |
| `control_approved` · `control_rejected` | backend (E4) |
| `job_done` · `job_failed` | 계약에 정의되어 있으나 지금 쓰는 쪽이 없다 |

- 계약의 `since` 파라미터는 지금 무시한다(늘 최근 50건).
- 계약 칸만 보낸다(저장용 `site` · `sk` · `ttl`은 빠짐).

### E6 새 진단 요청

`POST /api/v1/devices/{deviceId}/diagnosis` — 멱등 키 필수. 진단 작업(type `diagnosis`)을 만들고 ai-api(I3, `mode: "diagnosis"`)에 넘긴다. 끝나면 E2가 새 리포트를 준다.

```json
// 요청 (본문 생략 가능)
{"prompt": "역률이 떨어진 원인을 봐 줘"}
// 응답 202 (Location: /api/v1/jobs/job_01JD3W0A2B3C4D5E6F7G8H9J0K)
{"jobId": "job_01JD3W0A2B3C4D5E6F7G8H9J0K", "status": "queued"}
```

- `prompt`: 500자 이하 또는 없음. 없으면 작업 `request`는 "새 진단".
- 오류: 400(`prompt`), 404(설비 없음), ai-api 오류(I3 시작 실패 · 3초 초과 — 작업은 `failed`).

### E7 경보 확인

`POST /api/v1/devices/{deviceId}/alarm-ack` — 멱등 키 필수. 누가 언제 확인했는지 저장하고 C1 `alarmAck`로 보여 준다. 다시 확인하면 덮어쓴다.

```json
// 요청 (본문 생략 가능)
{"note": "현장 확인 중"}
// 응답 200
{"deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
 "alarmAck": {"by": "usr_01JD3P0A2B3C4D5E6F7G8H9J0K", "at": "2026-11-21T05:25:00Z", "note": "현장 확인 중"}}
```

- `by`는 본문이 아니라 세션 사용자 ID, `at`은 서버 시각.
- 오류: 400(`note` 500자 초과 · 글자가 아님), 404(설비 없음).

---

## F. 등록부

동작 설명: [features/registry.md](features/registry.md)

### F1 등록부

`GET /api/v1/registry` — 프로파일마다 최신 판 한 줄.

```json
{"items": [{"profileId": "prof_lselectric_gimac1000", "vendor": "LS ELECTRIC", "model": "GIMAC1000",
            "docVersion": "V4.4", "latestVersion": 1, "devicesCount": 1,
            "lastRegression": {"ts": "2026-11-21T06:00:00Z", "passRate": 1.0}}]}
```

- `devicesCount`: 그 프로파일을 쓰는 설비 수. `lastRegression`: 사이트의 마지막 정기 시험(프로파일이 생기기 전 실행이거나 실행이 없으면 null).

### F2 프로파일 상세

`GET /api/v1/registry/{profileId}?version=1`

```json
{
  "profileId": "prof_lselectric_gimac1000", "vendor": "LS ELECTRIC", "model": "GIMAC1000", "docVersion": "V4.4",
  "versions": [{"version": 1, "createdAt": "2026-11-21T05:02:00Z", "createdBy": "usr_01JD3Z0A2B3C4D5E6F7G8H9J0K",
                "reason": "approved", "pointsCount": 41}],
  "memory": [{"key": "poll_ms", "value": "1000"}],
  "selectedVersion": null,
  "points": null
}
```

- `versions`: 최신순 최대 100개. 제조사 · 모델 · 문서 판 · `memory`는 최신 판 값.
- `version`을 주면 그 판의 `profile.json`에서 포인트 목록(`pointId · labelKo · unit · access · source{fc, register, address, count, type} · evidence{page, row, text}`)과 `selectedVersion`을 채운다. 없으면 둘 다 null.
- 오류: 400(`version`이 1 이상 정수가 아님), 404(프로파일 · 판 · 프로파일 파일 없음).

### F3 장치 자동 인식

`POST /api/v1/devices/identify` — 접속 정보로 장치를 읽어(ai-api I5) 제조사 · 모델과 등록부 후보를 준다.

```json
// 요청
{"connection": {"transport": "modbus_tcp", "host": "10.0.3.21", "port": 5020, "slaveId": 1,
                "baud": null, "parity": null, "deviceInstance": null, "pollMs": 1000}}
// 응답 200
{"vendor": "LS ELECTRIC", "model": "GIMAC1000", "version": "virtual-1.0", "method": "modbus_43",
 "candidates": [{"profileId": "prof_lselectric_gimac1000", "version": 1, "score": 1.0}]}
```

- 오류: 400([접속 칸 규칙](#접속-칸-connection-규칙)), ai-api 오류(I5, 읽기 17초 — 설비가 답하지 않으면 409 `DEVICE_OFFLINE`).

### F4 등록부 프로파일로 연결

`POST /api/v1/devices` — **관리자만**, 멱등 키 필수. 같은 모델의 새 설비를 매뉴얼 없이 기존 프로파일로 연결한다. 빠른 시험(ai-api I6)이 모두 통과해야 설비 · IoT Thing · config Shadow를 만든다.

| 요청 칸 | 규칙 |
|---|---|
| `profileId` · `name` · `floor` | 글자, null 불가 (빈 글 허용, 빈 `profileId`는 404) |
| `site` | 비어 있지 않은 글자. 새 설비의 사이트가 된다(C1 · E3이 읽는 GSI `bySite`의 키). 화면은 설정 사이트를 보낸다. 빈 값이면 400 |
| `version` | int32 정수 |
| `connection` | [접속 칸 규칙](#접속-칸-connection-규칙) |

```json
// 요청
{"profileId": "prof_lselectric_gimac1000", "version": 1, "name": "PM-02", "site": "main", "floor": "2F",
 "connection": {"transport": "modbus_tcp", "host": "10.0.2.21", "port": 5020, "slaveId": 1,
                "baud": null, "parity": null, "deviceInstance": null, "pollMs": 1000}}
// 응답 201
{"deviceId": "dev_01JD3X0A2B3C4D5E6F7G8H9J0K", "quickTest": {"passed": 24, "total": 24}}
```

- 오류: 400(칸 규칙), 403 `FORBIDDEN`(member), 404(그 판 없음), 409 `CONFLICT`(빠른 시험 실패 — 아무것도 쓰지 않음 · 같은 deviceId가 이미 있음), ai-api 오류(I6, 읽기 22초), 502 `UPSTREAM_AI_FAILED`(I6 응답 모양 틀림), 500(Thing · Shadow 실패 — 방금 만든 설비 항목을 지움).

### 접속 칸 (connection) 규칙

A4 · F3 · F4가 같은 record `device/ConnectionSettings.Input`으로 읽는다. 8칸의 키가 모두 있어야 하고(null 허용 칸도 키는 필요), 이 8칸만 남긴다. 키가 빠지거나 타입이 틀리면 본문을 읽을 때 400이고 `detail`에 칸 경로(예: `connection.pollMs is invalid`)가 들어간다.

| 칸 | 규칙 |
|---|---|
| `transport` | `modbus_tcp` · `modbus_rtu` · `bacnet_ip` (그 밖의 값 · null은 400) |
| `pollMs` | int32 정수 (null 불가) |
| `host` · `parity` | 글자 또는 null |
| `port` · `slaveId` | int32 정수 또는 null |
| `baud` · `deviceInstance` | 정수 또는 null |

RTU 설비는 `host` · `port`, BACnet 설비는 `slaveId`가 null일 수 있다.
