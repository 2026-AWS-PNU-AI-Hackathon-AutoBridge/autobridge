# 내부 API 레퍼런스 — ai-api · 게이트웨이 HTTP

ai가 HTTP로 제공하는 두 서비스를 적는다.

- **ai-api** (`ai-api:8000`): backend만 부르는 내부 API I1~I8. 계약 원본은 [../contracts/openapi.internal.json](../contracts/openapi.internal.json), 예시는 [../contracts/examples.json](../contracts/examples.json)의 `internal`이다. 이 문서의 예시는 그 파일 그대로다.
- **게이트웨이 HTTP** (`edge-gateway:8090`): ai-api(I5) · backend(로컬 모드) · 가상 미터(로컬 모드)가 부르는 경로. 계약 파일 범위 밖이라 이 문서가 기준이다.

코드: [`api/`](../../ai/src/autobridge_ai/api/) · [`edge/main.py`](../../ai/src/autobridge_ai/edge/main.py). 코드가 계약과 다르면 `uv run pytest -m contract`가 실패한다.

## ai-api 공통

| 항목 | 규칙 |
|---|---|
| 기본 주소 | 운영 `http://ai-api:8000`(ECS Service Connect), 로컬 `http://localhost:8000` |
| 인증 | `/health` 밖 모든 경로에 `X-Internal-Token` 헤더. `AUTOBRIDGE_INTERNAL_TOKEN`과 상수 시간 비교(`hmac.compare_digest`). 다르면 401 `UNAUTHENTICATED`. 설정 토큰이 비어 있으면 `AUTOBRIDGE_ENV=local`만 통과하고, 운영은 토큰 없이 시작하지 않는다 |
| 토큰 출처 | 운영은 backend · ai-api · 게이트웨이가 같은 Secrets Manager 비밀 `internal-token`을 ECS 비밀로 받아 `AUTOBRIDGE_INTERNAL_TOKEN`에 넣는다(infra `backend.ts` · `ai-services.ts`). 로컬은 `scripts/dev.sh`가 같은 값을 세 프로세스에 넣는다 |
| 요청 ID | `X-Request-Id`를 받으면 그대로, 없으면 새 UUID를 만들어 응답 헤더와 Problem `requestId`에 쓴다 |
| 본문 | JSON, 칸 이름은 camelCase. 요청 · 응답은 계약 생성 모델(`contracts/internal_models.py`)로 읽고 쓴다 |
| 오류 | `application/problem+json` (아래 "오류") |
| API 문서 | `AUTOBRIDGE_ENV=local`에서만 `/docs` · `/redoc` · `/openapi.json`을 연다 |
| 재시도 | ai-api는 자동 재시도하지 않는다. 호출하는 쪽의 재시도 규칙은 아래 "다시 불러도 되나" 표를 따른다 |

### 다시 불러도 되나

| API | 다시 불러도 되나 | 이유 |
|---|---|---|
| I1 · I2 | 자동 재시도하지 않는다 | 부를 때마다 모델 · 받아쓰기 비용이 든다. 사용자가 다시 누르면 새로 부른다 |
| I3 | 된다(같은 작업은 한 번만 돈다) | 두 번째 호출도 202지만, 백그라운드 작업이 상태 조건(queued → running)에 걸려 아무것도 쓰지 않는다. 503 `SERVICE_BUSY`는 몇 초 뒤 한 번 다시 보낸다 |
| I4 | 된다 | 같은 jobId면 같은 결과(이미 확정한 판을 돌려줌) |
| I5 · I6 | 된다 | 장치 식별 · 가상 미터 시험만 하고 아무것도 저장하지 않는다 |
| I7 | 같은 작업을 두 번 보내지 않는다 | 로컬 실행기가 같은 작업을 두 번 돌린다 |
| 모든 API | 503 · 연결 실패 | 몇 초 뒤 한 번만 다시 보낸다. 504는 다시 보내지 않는다(I1 · I2는 비용) |

### 오류

모든 실패는 RFC 9457 Problem이다. 칸은 `type` · `title` · `status` · `detail` · `instance` · `code` · `requestId`이고, `type`은 `https://autobridge.dev/problems/{code를 소문자 · 하이픈으로}`다.

```json
{
  "type": "https://autobridge.dev/problems/review-not-done",
  "title": "확인 필요가 남았습니다.",
  "status": 409,
  "detail": "volt_avg, curr_avg",
  "instance": "/v1/profiles/finalize",
  "code": "REVIEW_NOT_DONE",
  "requestId": "4f6c2a1e-6c0b-4d55-9a8f-0f0d2b1f9e11"
}
```

| status | code | 언제 |
|---|---|---|
| 400 | `VALIDATION_FAILED` | 본문이 계약 모양과 다름(`detail`에 칸별 오류), 그 밖에 각 엔드포인트가 적은 경우 |
| 401 | `UNAUTHENTICATED` | 내부 토큰 없음 · 틀림 |
| 404 | `NOT_FOUND` | 없는 경로, 없는 자원 |
| 405 | `NOT_FOUND` | 경로는 있지만 메서드가 틀림 (status는 405, code는 `NOT_FOUND`) |
| 409 | `CONFLICT` · `REVIEW_NOT_DONE` · `DEVICE_OFFLINE` | 상태가 맞지 않음 (엔드포인트별) |
| 501 | `INTERNAL` | I3 설비 대화인데 운영 Agent Runtime이 설정되지 않음 |
| 502 | `UPSTREAM_AI_FAILED` | 모델 · Transcribe · 게이트웨이 호출 실패, 모델 답이 틀에 맞지 않음 |
| 503 | `SERVICE_BUSY` | I3 대화 작업 풀이 꽉 참 · 서버 종료 중 |
| 504 | `UPSTREAM_TIMEOUT` | 모델 · 받아쓰기 응답이 제한 시간을 넘음 |
| 500 | `INTERNAL` | 예상하지 못한 예외. `detail`에 원문 예외를 싣지 않고 로그에만 남긴다 |

### 시간 한도

backend는 아래 읽기 제한으로 ai-api를 부른다. ai-api는 그 안에서 끝나도록 내부 대기를 잡는다(모델 대화형 호출 15초 · 재시도 없음, 받아쓰기 18초, 게이트웨이 `/identify` 12초).

| API | ai-api 목표 | backend 읽기 제한 |
|---|---|---|
| I1 · I2 · I4 · I6 | 20초 | 22초 |
| I5 | 15초 (게이트웨이 대기 `GATEWAY_TIMEOUT_S` 12초) | 17초 |
| I3 · I7 | 1초 (바로 202) | 3초 |
| I8 | 1초 | — (ECS 상태 검사, 2초) |

권장 연결 제한은 2초다(Service Connect 안이라 연결이 길어지면 서비스가 내려간 것이다).

### 호출 예시

```bash
# 로컬 I1 — 토큰은 scripts/dev.sh가 넣은 AUTOBRIDGE_INTERNAL_TOKEN
curl -sS -X POST http://localhost:8000/v1/interpret \
  -H "X-Internal-Token: $AUTOBRIDGE_INTERNAL_TOKEN" -H 'X-Request-Id: req-local-1' \
  -H 'Content-Type: application/json' \
  -d '{"docKey": "doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X", "request": "전압, 전류, 순시 전력, 누적 전력량을 연결해 줘."}'
```

## 엔드포인트 한눈에

| ID | 메서드 · 경로 | 하는 일 | 요청 → 응답 | 부르는 쪽 (backend 공개 API) |
|---|---|---|---|---|
| [I1](#i1-post-v1interpret--요청-이해) | `POST /v1/interpret` | 요청 이해 | InterpretRequest → 200 Interpretation | A2 요청 해석 |
| [I2](#i2-post-v1transcribe--받아쓰기) | `POST /v1/transcribe` | 받아쓰기 | VoiceRequest → 200 VoiceResult | A3 음성 |
| [I3](#i3-post-v1chat--대화--진단-시작) | `POST /v1/chat` | 대화 · 진단 시작 | ChatTask → 202 (본문 없음) | E1 대화 · E6 새 진단 |
| [I4](#i4-post-v1profilesfinalize--프로파일-확정) | `POST /v1/profiles/finalize` | 프로파일 확정 | FinalizeRequest → 200 FinalizeResult | B3 승인 |
| [I5](#i5-post-v1devicesidentify--장치-인식) | `POST /v1/devices/identify` | 장치 인식 | IdentifyRequest → 200 IdentifyResult | F3 장치 인식 |
| [I6](#i6-post-v1devicesquick-test--빠른-시험) | `POST /v1/devices/quick-test` | 빠른 시험 | QuickTestRequest → 200 QuickTestResult | F4 설비 등록 |
| [I7](#i7-post-v1localpipeline--로컬-파이프라인) | `POST /v1/local/pipeline` | 로컬 파이프라인 (`AUTOBRIDGE_ENV=local`만) | LocalPipelineRequest → 202 | 로컬에서 A4 · C5 |
| [I8](#i8-get-health--상태) | `GET /health` | 상태 (토큰 없이) | → 200 Health | ECS 상태 검사 |

| 라우터 | 서비스 구현 (`api/wiring.py`가 설정으로 연결) |
|---|---|
| `routers/requests.py` (I1~I3) | `api/interpret.BedrockInterpreter` · `api/interpret.TranscribeTranscriber` · `api/chat.AgentChat` |
| `routers/profiles.py` (I4) | `store/registry.RegistryFinalizer` |
| `routers/devices.py` (I5 · I6) | `api/wiring.GatewayIdentifier` · `api/wiring.TwinQuickTester` |
| `routers/local.py` (I7) | `api/wiring.LocalRunner` → `pipeline/local_runner.start_pipeline` |
| `routers/health.py` (I8) | — |

라우터는 구현을 직접 import하지 않는다. 연결 방식은 [testing.md "API 시험"](testing.md#api-시험)에 있다.

## I1 `POST /v1/interpret` — 요청 이해

올린 매뉴얼과 사람의 요청 문장을 읽어 연결할 표준 포인트 · 되물을 질문 · 통신 기본값을 돌려준다.

| 요청 칸 | 형식 | 설명 |
|---|---|---|
| `docKey` | string · null | 올린 파일 키. S3 `uploads/{docKey}/source.{ext}` |
| `request` | string | 사람의 요청 문장 |

| 응답 칸 | 형식 | 설명 |
|---|---|---|
| `docType` | string | `text_pdf` · `scanned_pdf` · `excel` · `bacnet_list` · `unknown` (코드가 판별) |
| `pages` · `tableRows` | int · null | 쪽 수(PDF만) · 코드가 센 표 줄 수(글자 PDF만) |
| `wanted` · `recommended` | `[{pointId, labelKo, unit}]` | 요청한 포인트 · 더 권하는 포인트. 표준 포인트 사전 안에서만 고른다. `wanted`가 비면 사전 필수 4개 |
| `question` | object · null | `questions`의 첫 번째 |
| `questions` | `[{questionId, text, options[{value, label}]}]` | 되물을 질문 전체. `q_volt_kind` · `q_energy_dir` · `q_target_bms` |
| `defaults` | `{baud, parity, slaveId, evidence{page, row, text}}` · null | 매뉴얼의 통신 기본값과 근거 |
| `targetBmsHint` | string · null | 요청에서 읽은 대상 BMS |
| `candidatePoints` | `[{pointId, labelKo, unit, recommended}]` | 사전 전체. `wanted` · `recommended`가 앞에 `recommended: true`로 온다 |

처리:

1. `uploads/{docKey}/source.*`를 받아 `core/inspect`로 종류 · 쪽 수 · 표 줄 수를 센다(코드).
2. 글자 PDF면 통신 열쇠말(`COMM_WORDS` — baud · parity · slave · 국번 · 통신 …)이 있는 쪽 글자를 6000자(`MAX_TEXT`)까지 모은다. 설정 열쇠말(`SETTING_WORDS`)이 많은 쪽부터 넣는다.
3. 모은 글자와 요청을 `interpret` 모델에 구조화 출력으로 한 번 보낸다(`core/bedrock.interactive_client` — read_timeout 15초 · 재시도 없음).
4. 이름 · 단위는 사전에서 붙이고 겹치는 ID는 지운다. 질문은 모델 질문을 앞에, 코드 질문(전압 포인트면 `q_volt_kind`, 전력량이면 `q_energy_dir`, BMS 이름이 없으면 `q_target_bms`)을 뒤에 둔다.
5. 통신 기본값: baud 근거 원문이 그 쪽 글자에 있고 baud 값이 근거에 들어 있으면 모델 값을 쓴다. 모델이 비운 칸만 `NO_DEFAULTS`(9600 · none · 1)로 채우고 근거 끝에 "| 현장 확인: <칸> (매뉴얼에서 찾지 못함)"을 붙인다. baud 근거가 없으면 `NO_DEFAULTS`와 근거 `page 0` "매뉴얼에서 통신 기본값을 찾지 못함 — 현장 확인".

| 오류 | 언제 |
|---|---|
| 404 `NOT_FOUND` | 올린 파일이 없음 |
| 400 `VALIDATION_FAILED` | 올린 문서를 열 수 없음 (깨진 PDF 등) |
| 502 `UPSTREAM_AI_FAILED` | 모델 호출 실패 · 답이 틀에 맞지 않음 |
| 504 `UPSTREAM_TIMEOUT` | 모델 응답 시간 초과 |

예시 요청:

```json
{
  "docKey": "doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X",
  "request": "3층 분전반 전력미터의 전압, 전류, 순시 전력, 누적 전력량을 BMS에 연결해 줘."
}
```

예시 응답 (`candidatePoints`는 앞 일부만):

```json
{
  "docType": "text_pdf",
  "pages": 21,
  "tableRows": 332,
  "wanted": [
    {"pointId": "volt_avg", "labelKo": "평균 전압", "unit": "V"},
    {"pointId": "curr_avg", "labelKo": "평균 전류", "unit": "A"},
    {"pointId": "power_active_total", "labelKo": "순시 유효전력", "unit": "kW"},
    {"pointId": "energy_active_import", "labelKo": "누적 전력량", "unit": "kWh"}
  ],
  "recommended": [
    {"pointId": "pf_total", "labelKo": "역률", "unit": null},
    {"pointId": "freq", "labelKo": "주파수", "unit": "Hz"}
  ],
  "question": {
    "questionId": "q_volt_kind",
    "text": "\"전압\"은 평균 상전압(30001)인가요, 선간전압(30017~)인가요?",
    "options": [
      {"value": "volt_avg", "label": "평균 상전압"},
      {"value": "volt_ll", "label": "선간전압 3개"}
    ]
  },
  "defaults": {
    "baud": 38400,
    "parity": "none",
    "slaveId": 1,
    "evidence": {"page": 1, "row": null, "text": "통신 기본값"}
  },
  "targetBmsHint": null,
  "questions": [
    {
      "questionId": "q_volt_kind",
      "text": "\"전압\"은 평균 상전압(30001)인가요, 선간전압(30017~)인가요?",
      "options": [
        {"value": "volt_avg", "label": "평균 상전압"},
        {"value": "volt_ll", "label": "선간전압 3개"}
      ]
    },
    {
      "questionId": "q_target_bms",
      "text": "어느 BMS에 연결하나요?",
      "options": [
        {"value": "bacnet_ip", "label": "BACnet/IP"},
        {"value": "modbus_tcp", "label": "Modbus TCP"},
        {"value": "rest", "label": "REST"}
      ]
    }
  ],
  "candidatePoints": [
    {"pointId": "volt_avg", "labelKo": "평균 전압", "unit": "V", "recommended": true},
    {"pointId": "volt_ab", "labelKo": "AB상 선간전압", "unit": "V", "recommended": false}
  ]
}
```

## I2 `POST /v1/transcribe` — 받아쓰기

| 요청 칸 | 형식 | 설명 |
|---|---|---|
| `audioKey` | string | 올린 음성 키. S3 `uploads/{audioKey}/source.{ext}` |

| 응답 칸 | 형식 | 설명 |
|---|---|---|
| `text` | string | 첫 transcript |

처리: 확장자가 webm · ogg · mp3 · mp4 · m4a · wav · flac · amr 중 하나인 원본으로 Amazon Transcribe 작업(ko-KR)을 시작하고 1초마다 상태를 본다. 끝나면 Transcribe 작업을 지운다(못 지우면 무시).

| 오류 | 언제 |
|---|---|
| 400 `VALIDATION_FAILED` | 받아쓸 수 없는 형식 |
| 502 `UPSTREAM_AI_FAILED` | 작업 FAILED · 호출 실패 |
| 504 `UPSTREAM_TIMEOUT` | 18초(`TRANSCRIBE_WAIT_S`) 안에 끝나지 않음 |

요청:

```json
{"audioKey": "doc_01JD3Q9A1B2C3D4E5F6G7H8J9K"}
```

응답:

```json
{"text": "3층 분전반 미터 전압이랑 전류 연결해 줘"}
```

## I3 `POST /v1/chat` — 대화 · 진단 시작

202를 먼저 돌려주고 백그라운드(스레드 풀 8개, `MAX_WORKERS`)에서 처리한 뒤, 답을 `autobridge_jobs`의 그 작업(`jobId`)에 쓴다. backend는 작업을 `queued`로 만든 뒤 이 API를 부른다.

| 요청 칸 | 형식 | 설명 |
|---|---|---|
| `jobId` | string | 답을 쓸 대화 작업 |
| `prompt` | string | 질문 |
| `contextJobId` | string · null | 작업 대화의 대상 연동 작업 |
| `deviceId` | string · null | 있으면 설비 대화 |
| `screen` | string | 질문한 화면 |
| `mode` | `chat` · `diagnosis` · null | `diagnosis`면 새 진단(E6). 없으면 `chat` |

| 갈래 | 조건 | 처리 | `result` (ChatResult) |
|---|---|---|---|
| 설비 대화 | `deviceId` 있음 | 운영 Agent Runtime에 `{deviceId, prompt}` | `answer`(진단 finding) · `evidence` · `agent: "ops"` · `createdRequestId`(제어 제안 ID 또는 null) |
| 새 진단 | `mode: "diagnosis"` | 운영 Agent에 진단을 맡기고, 진단이 저장되지 않았거나 Runtime이 없으면 최근 60분 경보 비트로 코드 진단을 남긴다 | 같음 |
| 작업 대화 | `deviceId` 없음 | `contextJobId` 작업 · 포인트를 읽기만 하고 `interpret` 모델에 한 번. 답의 `pointIds`에 해당하는 포인트 근거 원문을 코드가 `evidence`로 붙인다 | `answer` · `evidence` · `agent: "repair"` · `createdRequestId: null` |

- 쓰는 칸: `queued → running`(이전 상태 조건 — 맞지 않으면 아무것도 쓰지 않음) → 끝나면 `running → done` + `result` · `tokens` · `costUsd` · `updatedAt`, 실패하면 `running → failed` + `error {code, message}`.
- ChatResult는 계약 파일에 스키마가 없다. 칸은 위 표가 기준이다.

| 오류 (202 전에 동기로) | 언제 |
|---|---|
| 400 `VALIDATION_FAILED` | `mode: "diagnosis"`인데 `deviceId`가 없음 |
| 501 `INTERNAL` | 설비 대화인데 `AUTOBRIDGE_OPS_RUNTIME_ARN`이 없음 |
| 503 `SERVICE_BUSY` | 대화 작업 8개가 모두 도는 중 · 서버 종료 중 |

```json
{
  "jobId": "job_01JD3U0A2B3C4D5E6F7G8H9J0K",
  "prompt": "B상 전류는 왜 빠졌어?",
  "contextJobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K",
  "deviceId": null,
  "screen": "review",
  "mode": "chat"
}
```

## I4 `POST /v1/profiles/finalize` — 프로파일 확정

검토가 끝난 초안(`profile.draft.json`)에 사람 수정을 반영해 버전이 붙은 `profile.json`을 만들고 등록부(`autobridge_registry`)에 올린다. 코드: `store/registry.RegistryFinalizer`.

| 요청 칸 | 형식 | 설명 |
|---|---|---|
| `jobId` | string | 연동 작업 |
| `approver` | string | 승인자 — 프로파일 `createdBy` |

| 응답 칸 | 형식 | 설명 |
|---|---|---|
| `profileId` · `profileVersion` | string · int | 등록된 프로파일 · 버전 |
| `s3Key` | string | `profiles/{profileId}/v{n}/profile.json` |
| `pointsCount` | int | 포인트 수 |
| `vendor` · `model` | string | 장비 제조사 · 모델 (표시 이름) |

처리:

1. `autobridge_jobs`에서 작업을 읽는다. `status`가 `review` · `approved`가 아니거나 `draftKey`가 없으면 409.
2. `autobridge_job_points`를 모두 읽는다. `confidence=review`이고 `reviewStatus=pending`인 줄이 남았으면 409 `REVIEW_NOT_DONE`(`detail`에 pointId).
3. `reviewStatus=edited` 줄의 `editedChanges`를 초안에 덮는다. 안쪽 객체는 칸 단위로 합친다. `editedChanges`는 아래 허용 칸의 일부(camelCase)이거나 검토 화면의 ReviewChanges(`unit` · `scale` · `wordOrder` · `choice` — Point 칸으로 바꿈)다.

   | 바꿀 수 있는 칸 (`EDITABLE`) | 바꿀 수 없는 칸 (400) |
   |---|---|
   | `unit` · `kind` · `range` · `requires` · `bacnet` · `transform.{expr, inputs}` · `source.{type, wordOrder, address, register, count}` | `access` · `source.fc` · `labelKo` · `evidence` · `pointId`, 그 밖의 칸. 쓰기 포인트(`access=write`)는 `source.address` · `register` · `count`도 (`WRITE_LOCKED`) |

   제어 허용 목록 · 차단 판단에 쓰는 칸을 사람 편집으로 바꾸지 못하게 하려는 규칙이다.
4. 등록부에서 그 `profileId`의 버전을 최신부터 거슬러 본다. 어느 버전 `profile.json`의 S3 메타데이터 `job-id`가 같은 jobId면 새 버전 없이 그 결과를 돌려준다(멱등).
5. 새 버전 n = 최신 + 1(없으면 1). S3에 v{n}이 이미 있으면 다른 작업 것이면 409, 이 작업 것이면(앞 시도가 S3까지만 쓰고 끊김) 그 파일을 그대로 쓰고 8로 간다. 없으면 `createdBy` = approver, `createdAt` = 지금(UTC), 생성 모델 `ProfileDoc`으로 검증하고 읽기 묶음을 다시 만든다.
6. 규칙 검사(`core/validate.validate_profile`, 쪽 글자 `pages/{docKey}/p{n}.txt`). error가 있으면 409 `CONFLICT`(앞 10개를 `detail`에). 쪽 글자가 없는 문서는 근거(EVIDENCE) 검사를 뺀다.
7. S3 `profiles/{profileId}/v{n}/profile.json`을 `If-None-Match: *`, 메타데이터 `job-id`로 쓴다.
8. `autobridge_registry`에 `attribute_not_exists(profileId)` 조건 PutItem. 칸 값은 S3 파일 내용에서 가져온다: `profileId` · `version` · `createdAt` · `createdBy` · `reason`(사람 수정이 있으면 `human_edit`, 없으면 `approved`) · `pointsCount` · `vendor` · `model` · `docVersion` · `s3Key` · `docHash`(= ProfileDoc `sourceDocHash`).

| 오류 | 언제 |
|---|---|
| 400 `VALIDATION_FAILED` | 바꿀 수 없는 칸을 고친 사람 수정, 합친 결과가 ProfileDoc 모양이 아님 |
| 404 `NOT_FOUND` | 작업이 없음 |
| 409 `CONFLICT` | 확정할 수 있는 상태가 아님 · 규칙 검사 error · 같은 버전이 이미 있음(다른 작업) |
| 409 `REVIEW_NOT_DONE` | 확인 필요가 남음 |

요청:

```json
{"jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K", "approver": "engineer-01"}
```

응답:

```json
{
  "profileId": "prof_lselectric_gimac1000",
  "profileVersion": 1,
  "s3Key": "profiles/prof_lselectric_gimac1000/v1/profile.json",
  "pointsCount": 41,
  "vendor": "LS ELECTRIC",
  "model": "GIMAC1000"
}
```

## I5 `POST /v1/devices/identify` — 장치 인식

게이트웨이 `POST {AUTOBRIDGE_EDGE_URL}/identify`(같은 내부 토큰)로 Modbus 43번 장치 식별을 읽고, 등록부에서 제조사 · 모델이 같은 프로파일의 최신 버전을 `candidates`(score 1.0)로 붙인다. 이름 비교는 공백 · 대소문자 · 기호를 무시하고, 응답의 `vendor` · `model`은 표시 이름(예: `LS ELECTRIC`)으로 맞춘다.

| 요청 칸 | 형식 | 설명 |
|---|---|---|
| `connection` | Connection | `transport` · `host` · `port` · `slaveId` · `baud` · `parity` · `deviceInstance` · `pollMs` (모두 필수, 일부 null 가능) |

| 응답 칸 | 형식 | 설명 |
|---|---|---|
| `vendor` · `model` · `version` | string · null | 장치가 답한 값 |
| `method` | string | `modbus_43` |
| `candidates` | `[{profileId, version, score}]` | 등록부 후보 |

| 오류 | 언제 |
|---|---|
| 400 `VALIDATION_FAILED` | 게이트웨이가 허용하지 않는 주소 · 포트 (운영) |
| 409 `DEVICE_OFFLINE` | 장치가 식별에 답하지 않음 |
| 502 `UPSTREAM_AI_FAILED` | 게이트웨이에 닿지 못함 · 그 밖의 게이트웨이 오류 |

요청:

```json
{
  "connection": {
    "transport": "modbus_tcp", "host": "10.0.3.21", "port": 5020, "slaveId": 1,
    "baud": null, "parity": null, "deviceInstance": null, "pollMs": 1000
  }
}
```

응답:

```json
{
  "vendor": "LS ELECTRIC",
  "model": "GIMAC1000",
  "version": "virtual-1.0",
  "method": "modbus_43",
  "candidates": [{"profileId": "prof_lselectric_gimac1000", "version": 1, "score": 1.0}]
}
```

## I6 `POST /v1/devices/quick-test` — 빠른 시험

S3 `profiles/{profileId}/v{version}/profile.json`을 읽어 `twin/run_twin_test`(시나리오마다 새 가상 미터)로 시험한다. 요청의 `connection`은 쓰지 않는다 — 시험용 가상 미터가 같은 프로세스 안에서 따로 뜬다.

| 요청 칸 | 형식 | 설명 |
|---|---|---|
| `profileId` · `version` | string · int | 시험할 확정 프로파일 |
| `connection` | Connection | 계약상 필수, 현재 쓰지 않음 |

| 응답 칸 | 형식 | 설명 |
|---|---|---|
| `passed` · `total` | int | 통과 항목 · 전체 항목 (GIMAC1000 가상 미터 24, 일반 가상 미터 12) |
| `failed` | array | 실패 항목 `{scenario, pointId, kind, read}` — 기대값은 넣지 않는다 |

| 오류 | 언제 |
|---|---|
| 404 `NOT_FOUND` | 프로파일이 없음 |
| 409 `CONFLICT` | 시험할 수 없는 프로파일 (핵심 값이 없음 등) |

응답:

```json
{"passed": 24, "total": 24, "failed": []}
```

## I7 `POST /v1/local/pipeline` — 로컬 파이프라인

`AUTOBRIDGE_ENV=local`에서만 열린다(아니면 토큰 검사 전에 404). Step Functions 대신 같은 단계 핸들러를 차례로 부르는 `pipeline/local_runner.start_pipeline`을 백그라운드로 시작하고 바로 202를 돌려준다. 순서 · 입출력은 [pipeline.md](pipeline.md#로컬-실행기-i7).

| 요청 칸 | 형식 | 설명 |
|---|---|---|
| `jobId` | string | 작업 |
| `entry` | string | `full` · `twin_test`. 그 밖의 값(`regression` 등)도 202로 받지만, 로컬 실행기가 백그라운드에서 바로 실패 처리한다(작업이 있으면 `failed`, 없으면 로그만) |
| `fault` | object · null | 고장 시험이면 `{"type": "word_swap"}` 같은 FaultRequest |

```json
{"jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K", "entry": "full", "fault": null}
```

## I8 `GET /health` — 상태

토큰 없이 부른다.

| 응답 칸 | 설명 |
|---|---|
| `status` | `ok` |
| `version` | 패키지 버전. 이미지에 `AUTOBRIDGE_BUILD_SHA`가 있으면 `+<커밋 12자>` |
| `contract` | 코드가 맞춘 계약 버전 (`autobridge_ai.CONTRACT_VERSION`) |

```json
{"status": "ok", "version": "0.1.0+3f9a1c2b7d4e", "contract": "1.8.1"}
```

## 게이트웨이 HTTP (`edge-gateway:8090`)

| 항목 | 규칙 |
|---|---|
| 인증 | 토큰이 설정돼 있으면 `/health` 밖은 `X-Internal-Token`이 맞아야 한다. 틀리면 401 `UNAUTHORIZED`. 운영(`AUTOBRIDGE_ENV=aws`)은 토큰 없이 시작하지 않는다 |
| 오류 | 모든 오류가 Problem(`application/problem+json`)이고 모양은 ai-api와 같다. 틀린 본문은 400 `VALIDATION_FAILED`, 없는 경로는 404 `NOT_FOUND` |
| API 문서 | 로컬에서만 `/docs` · `/openapi.json` |

| 경로 | 부르는 쪽 | 요청 → 응답 |
|---|---|---|
| `GET /health` | 상태 검사 | → `{status, version, contract}` (I8과 같은 모양) |
| `POST /identify` | ai-api I5 | IdentifyRequest(`connection`) → `{vendor, model, version, method: "modbus_43"}`. 답이 없으면 409 `DEVICE_OFFLINE`, 운영에서 허용 밖 주소 · 포트면 400 `VALIDATION_FAILED` |
| `GET /local/shadow?thingName=autobridge-{deviceId}&name=config\|command\|twin` | backend (로컬) | → `{"state": {"desired", "reported"}}` (GetThingShadow 모양) |
| `GET /local/shadow?name=twin` (thingName 생략) | 가상 미터 (로컬) | → `{"items": [{"thingName", "version", "state"}]}` — 그 이름의 Shadow 전부, `version`은 desired가 바뀐 순서 |
| `POST /local/shadow?thingName=…&name=…` | backend (로컬) · 가상 미터 (twin reported) | `{"state": {"desired": {...}}}` 또는 `{"state": {"reported": {...}}}` → 바뀐 문서 (UpdateThingShadow 모양). reported는 `name=twin`만(아니면 400). twin desired는 ShadowTwinDesired로 검사(틀리면 400) |
| `DELETE /local/shadow?thingName=…` | backend (로컬, 설비 정리) | 그 Thing의 Shadow 삭제, 그 설비 폴링 중지 → `{"deleted": …}` |

- `/identify`: Modbus 43번(0x2B/0x0E) 기본 객체 0 · 1 · 2를 읽는다(대기 2초). 운영에서는 사설 · 루프백 주소와 `AUTOBRIDGE_IDENTIFY_PORTS`(기본 502 · 5020)의 포트만 접속한다. 로컬은 제한이 없다.
- `/local/shadow`는 `AUTOBRIDGE_IOT_MODE=local`에서만 받는다(아니면 404 `NOT_FOUND`). `thingName`이 `autobridge-`로 시작하지 않거나 `name`이 config · command · twin 밖이면 400 `VALIDATION_FAILED`.

```bash
# 로컬: config Shadow desired 쓰기 (backend가 IoT 대신 부르는 모양)
curl -X POST 'http://localhost:8090/local/shadow?thingName=autobridge-dev_01JD3S1A2B3C4D5E6F7G8H9J0K&name=config' \
  -H "X-Internal-Token: $AUTOBRIDGE_INTERNAL_TOKEN" -H 'Content-Type: application/json' \
  -d '{"state": {"desired": {"profileId": "prof_lselectric_gimac1000", "profileVersion": 1,
       "s3Key": "profiles/prof_lselectric_gimac1000/v1/profile.json",
       "connection": {"transport": "modbus_tcp", "host": "virtual-meter", "port": 5020, "slaveId": 1,
                      "baud": null, "parity": null, "deviceInstance": null, "pollMs": 1000}}}}'
```

## 시험

시험 목록은 [testing.md "API 시험"](testing.md#api-시험)에 있다.

## 알려진 한계

- I3 작업 대화는 읽기 전용 모델 답이고 Agent 도구(매뉴얼 쪽 읽기 등)는 쓰지 않는다.
- ChatResult는 계약 파일에 스키마가 없어, 시험(`tests/unit/test_chat.py`의 `CHAT_RESULT`)이 칸을 직접 정해 확인한다.
- I1은 글자 PDF에서만 통신 기본값을 찾는다. 스캔 PDF · Excel은 현장 확인 기본값을 쓴다.
- `editedChanges`는 B2 `changes`를 그대로 저장한 값이다. 계약 1.8.1의 ReviewChanges(`unit` · `scale` · `wordOrder` · `choice`)가 화면이 보내는 모양이고, 정의 밖 칸을 막지 않으므로 Point 칸 일부도 받아 해석한다.
- 게이트웨이의 401 `code`는 `UNAUTHORIZED`이고 ai-api는 `UNAUTHENTICATED`다.
