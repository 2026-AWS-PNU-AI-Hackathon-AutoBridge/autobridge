# 공통 규칙

모든 공개 API(`/api/v1/…`)에 같이 적용되는 규칙이다. 각 API의 요청 · 응답은 [api.md](api.md), 로그인 · CSRF는 [auth.md](auth.md).

## 요청 형식

| 항목 | 규칙 |
|---|---|
| 기본 주소 | `/api` (Spring `server.servlet.context-path`). 계약의 `servers: /api` + 경로 `/v1/...` = `/api/v1/...` |
| JSON | 키는 camelCase, 열거값은 소문자 snake (`modbus_tcp`, `needs_human`) |
| 빈 값 | 모든 칸을 항상 보낸다. 값이 없으면 `null` 또는 빈 목록 |
| 시각 | ISO 8601 UTC 글자. 그래프 점만 `[epochMs, 값]` |
| ID | 접두사 + ULID 26자 (`job_…` · `doc_…` · `dev_…` · `usr_…` · `ntf_…`) |
| 인증 | 쿠키 `AB_SESSION` ([auth.md](auth.md)) |
| CSRF | GET · HEAD · OPTIONS 밖의 요청은 `X-XSRF-TOKEN` 헤더 = `XSRF-TOKEN` 쿠키 값 ([auth.md](auth.md#csrf)) |

### 헤더

| 헤더 | 방향 | 설명 |
|---|---|---|
| `X-Request-Id` | 요청 · 응답 | UUID면 그대로 쓰고, 없거나 UUID가 아니면 서버가 새로 만든다. 응답 헤더 · Problem `requestId` · 로그 · ai-api 호출에 같은 값 |
| `X-XSRF-TOKEN` | 요청 | 쓰기 요청의 CSRF 토큰 |
| `Idempotency-Key` | 요청 | 멱등 키(UUID). A4 · B3 · C5 · E1 · E4 · E6 · E7 · F4에 필수 ([멱등 키](#멱등-키)) |
| `Location` | 응답 | 202 응답의 작업 조회 주소 `/api/v1/jobs/{jobId}` |
| `Retry-After` | 응답 | 429 · 진행 중인 멱등 요청(409)에서 다시 보낼 때까지 기다릴 초 |

## 요청 검사

요청 본문은 계약 타입 그대로만 받는다. 본문은 컨트롤러가 받는 record로 읽히고, 검사는 두 번에 걸쳐 일어난다.

| 단계 | 무엇을 막나 | 예 (`detail`) |
|---|---|---|
| 1. 본문 읽기 (Jackson) | 타입 오류 — 글자 칸에 숫자 · 참거짓, 정수 칸에 소수 · 글자 · int32 범위 밖 수, 참거짓 칸에 숫자 · 글자, 계약 밖 enum 값, `connection` 여덟 칸 중 빠진 칸, JSON 문법 오류 | `size is invalid` · `connection.pollMs is invalid` · `Request body is not valid JSON` |
| 2. `@Valid` (Bean Validation) | 범위 · 필수 — `@NotBlank` · `@NotNull` · `@Size` · `@Min`/`@Max` · `@DecimalMin`/`@DecimalMax` | `x must be less than or equal to 1` · `device.site must not be blank` |

- 둘 다 400 `VALIDATION_FAILED` Problem이다. `detail`에 틀린 칸의 경로(`connection.pollMs`, 목록이면 `siteChecks[0].id`처럼)를 적는다. 여러 칸이 틀리면 `; `로 이어 적는다. 응답 모양(Problem 칸)은 다른 오류와 같다.
- 자동 타입 변환은 하지 않는다(`config/JacksonConfig`). 예를 들어 `"size": "1843200"`(글자)이나 `"pollMs": 1000.5`는 400이다.
- 계약에 없는 칸은 무시한다(오류도 아니고 저장도 하지 않는다).
- 본문 검사는 컨트롤러 메서드에 들어가기 전에 끝난다. 그래서 400 본문 오류는 멱등 키 저장 전에 나고, 멱등 저장소에 남지 않는다([멱등 키](#멱등-키)).
- 경로 · 쿼리 파라미터(예: A7 `limit`, C3 `range`)와 업무 규칙(예: B2 `edit`인데 `changes` 없음)은 서비스가 검사하고, 틀리면 역시 400 `VALIDATION_FAILED`다.

## 요청이 지나는 길

```text
요청 → RequestIdFilter → EdgeSecretFilter → CsrfCookieFilter
     → 보안 체인(SessionFilter → RateLimitFilter → OAuth2 로그인 → 인가)
     → 본문 읽기 · @Valid → 컨트롤러 → (쓰기) IdempotentRequests → IdempotencyService
     → 서비스 → 저장소 → DynamoDB · S3 · IoT · Step Functions · ai-api
오류 → ProblemHandler(컨트롤러) · ProblemWriter(필터) · ErrorPageController(그 밖) → Problem
```

필터 · `ProblemHandler` · `ProblemWriter` · `ErrorPageController` · `IdempotentRequests`는 `common.web` 패키지(CSRF · 세션은 `auth`)에 있다. 계층 규칙은 [README.md](README.md#계층-규칙).

| 단계 | 하는 일 | 실패 |
|---|---|---|
| `RequestIdFilter` | 요청 ID를 정하고 응답 헤더 · 로그 MDC(`requestId`)에 넣음 | — |
| `EdgeSecretFilter` | 공개 입구 프록시가 붙이는 `X-Edge-Secret`이 설정값(`AUTOBRIDGE_EDGE_SECRET`)과 같은지 확인. 맞을 때만 `X-Client-IP`를 요청자 IP로 믿는다. `/actuator/**`는 검사하지 않는다. 설정값이 비면(로컬) 검사하지 않는다 | 403 `FORBIDDEN` |
| `CsrfCookieFilter` | `XSRF-TOKEN` 쿠키 발급, 쓰기 요청의 헤더 확인. 인증보다 먼저 돈다 | 403 `FORBIDDEN` |
| `SessionFilter` | `AB_SESSION` 확인 → 역할 결정 | 보호된 경로면 401 `UNAUTHENTICATED` |
| `RateLimitFilter` | 요청 수 제한 | 429 `RATE_LIMITED` |
| 인가 | 관리자 전용 API 확인 | 403 `FORBIDDEN` |

## 오류 응답

모든 실패는 RFC 9457 Problem Details(`Content-Type: application/problem+json`)에 계약 칸 `code` · `requestId`를 더한 모양이다. 프레임워크 오류(잘못된 JSON · 없는 경로 · 허용되지 않은 메서드 · 미디어 타입)도 같은 모양이다.

```json
{
  "type": "https://autobridge.dev/problems/not-approved",
  "title": "접근 권한이 없습니다.",
  "status": 403,
  "detail": "Request is not approved",
  "instance": "/api/v1/control-requests/cr_01JD3V0A2B3C4D5E6F7G8H9J0K/decision",
  "code": "NOT_APPROVED",
  "requestId": "4f6c2a1e-6c0b-4d55-9a8f-0f0d2b1f9e11"
}
```

| 칸 | 값 |
|---|---|
| `type` | `https://autobridge.dev/problems/` + `code`를 소문자 · `-`로 바꾼 글 |
| `title` | HTTP 상태별 고정 문장(400 "요청 값이 올바르지 않습니다." · 401 "로그인이 필요합니다." · 403 "접근 권한이 없습니다." · 404 "대상을 찾을 수 없습니다." · 409 "현재 상태와 요청이 충돌합니다." · 429 "요청이 너무 많습니다." · 그 밖 "요청을 처리할 수 없습니다.") |
| `detail` | 사람이 읽는 설명. 화면 문구로 쓰지 말고 `code`로 분기한다 |
| `instance` | 요청 경로 (`/api/...`) |
| `code` | 아래 표 |
| `requestId` | `X-Request-Id`와 같은 값 |

### 오류 코드

code는 14개이고 `common/ErrorCode` enum이 code마다 HTTP 상태를 정한다. 값은 계약 `Problem.code` enum과 같다(`RequestTypesContractTest`가 확인).

| code | HTTP | 언제 |
|---|---|---|
| `VALIDATION_FAILED` | 400 | 요청 값 · 형식이 틀림([요청 검사](#요청-검사)), 멱등 키가 UUID가 아님. 프레임워크의 400 · 405 · 406 · 413 · 415도 이 code |
| `UNAUTHENTICATED` | 401 | 로그인하지 않음 · 세션 만료 · 허용 목록에서 빠짐 · 로그아웃된 세션 |
| `FORBIDDEN` | 403 | 관리자 전용 API를 member가 부름, CSRF 토큰 불일치, 입구 비밀 불일치 ([대처](#403-forbidden-대처)) |
| `NOT_APPROVED` | 403 | 승인되지 않은 제어 요청을 실행하려 함 (E4 `execute`) |
| `COMMAND_NOT_ALLOWED` | 403 | 허용 목록 밖 명령 · 가상 미터가 아닌 설비 (E4) |
| `NOT_FOUND` | 404 | ID 없음, 올린 파일 없음 |
| `CONFLICT` | 409 | 지금 상태와 맞지 않음, 같은 멱등 키의 첫 요청이 아직 처리 중(`Retry-After: 1`) |
| `REVIEW_NOT_DONE` | 409 | 확인 필요 포인트가 남았는데 승인 (B3) |
| `DEVICE_OFFLINE` | 409 | 설비 통신 끊김 (E4 · F3) |
| `IDEMPOTENCY_CONFLICT` | 409 | 같은 멱등 키에 다른 본문 |
| `RATE_LIMITED` | 429 | 요청 수 제한 초과 (`Retry-After`) |
| `INTERNAL` | 500 | 그 밖의 서버 오류 · AWS 호출 실패 |
| `UPSTREAM_AI_FAILED` | 502 | ai-api 오류 · 연결 실패 · 응답 모양 틀림, 파이프라인 시작 실패 ([ai-api 오류](#ai-api에서-넘어오는-오류)) |
| `UPSTREAM_TIMEOUT` | 504 | ai-api 읽기 시간 한도 초과 (로컬 파이프라인 I7의 3초 포함) |

- 로그: 500은 ERROR(스택 포함), 502 · 504는 WARN.

### ai-api에서 넘어오는 오류

ai-api 내부 API(I1~I7)를 부르는 공개 API(A2 · A3 · A4(로컬) · B3 · B4 · C5(로컬) · E1 · E6 · F3 · F4)는 모두 같은 규칙으로 오류를 바꾼다(`ai/AiApiClient`). 각 API 절의 "오류"는 이 절을 가리킨다.

| ai-api 결과 | backend 응답 |
|---|---|
| 4xx Problem이고 `code`가 `VALIDATION_FAILED`(400) · `REVIEW_NOT_DONE`(409) · `CONFLICT`(409) · `NOT_FOUND`(404)이며 HTTP 상태도 그 code의 상태와 같음 | 같은 상태 · 같은 `code`. `detail`은 ai-api Problem의 `title` + `detail` |
| 409 Problem이고 `code`가 `DEVICE_OFFLINE` | 409 `DEVICE_OFFLINE` |
| 그 밖의 4xx · 5xx (code가 다르거나 상태가 맞지 않음, Problem이 아님) | 502 `UPSTREAM_AI_FAILED` |
| 연결 실패 · 내부 토큰 미설정 · 2xx인데 응답 모양이 다름 | 502 `UPSTREAM_AI_FAILED` |
| 읽기 시간 한도 초과 ([바깥 호출 시간 한도](#바깥-호출-시간-한도)) | 504 `UPSTREAM_TIMEOUT` |

- 예: B3 승인에서 I4 규칙 검사가 실패하면 ai-api가 409 `CONFLICT`를 주고, 화면도 502가 아니라 409 `CONFLICT`를 받는다. 깨진 문서로 A2를 부르면 ai-api의 400 `VALIDATION_FAILED`가 그대로 온다.
- 502로 바꿀 때 ai-api가 준 설명은 화면에 보내지 않고 로그에만 남긴다.
- 비용이 드는 호출이라 자동 재시도하지 않는다.

### 403 FORBIDDEN 대처

CSRF 실패 · 권한 없음 · 입구 비밀 불일치가 모두 403 `FORBIDDEN`이고, `detail`로 나누지 않는다. 화면은 이렇게 한다.

1. 쓰기 요청(GET · HEAD · OPTIONS 밖)이 403 `FORBIDDEN`이면 아무 GET(예: G1 `/api/v1/me`)을 한 번 불러 `XSRF-TOKEN` 쿠키를 다시 받는다.
2. 새 쿠키 값을 `X-XSRF-TOKEN`에 넣고 **한 번만** 다시 보낸다. 멱등 키가 있는 요청이면 같은 키를 쓴다(403은 CSRF 단계에서 나서 멱등 저장소에 닿지 않는다).
3. 그래도 403이면 권한 문제로 보고 사용자에게 알린다. 더 재시도하지 않는다.

## 요청 수 제한

메모리 토큰 버킷(`RateLimiter`)으로 센다. 키는 로그인 사용자 ID, 로그인 전이면 요청자 IP다. 버킷은 한도만큼 차 있다가 기간 동안 고르게 다시 찬다. 넘으면 429 `RATE_LIMITED`와 `Retry-After`(초, 최소 1)를 준다.

| 대상 | 기본 한도 | 키 | 환경 변수 |
|---|---|---|---|
| 쓰기 — `/api/v1/**`의 GET · HEAD · OPTIONS 밖 요청 전부 | 분당 30 | 사용자 | `AUTOBRIDGE_RATE_LIMIT_WRITE_PER_MINUTE` |
| AI를 부르는 POST — A2 · A3 · A4 · E1 · E6 · C5 (쓰기 한도도 함께 셈) | 분당 5 · 하루 100 | 사용자 | `AUTOBRIDGE_RATE_LIMIT_AI_PER_MINUTE` · `AUTOBRIDGE_RATE_LIMIT_AI_PER_DAY` |
| 로그인 시작 · 콜백 · 개발용 로그인 | 분당 10 | IP | `AUTOBRIDGE_RATE_LIMIT_LOGIN_PER_MINUTE` |
| 끄기 | — | — | `AUTOBRIDGE_RATE_LIMIT_ENABLED=false` (local 프로필 기본) |

- 읽기(GET · HEAD · OPTIONS)와 상태 확인(`/actuator/**`)은 제한하지 않는다. 429는 쓰기 API(POST · PUT · PATCH · DELETE)와 로그인 경로에서만 난다.
- 프로세스마다 따로 센다. 서버 인스턴스를 늘리면 실제 한도도 그만큼 커진다. 평소 인스턴스 1개(배포 중 잠깐 2개)를 전제로 고른 방식이다.

## 멱등 키

쓰기 API 중 A4 · B3 · C5 · E1 · E4 · E6 · E7 · F4는 `Idempotency-Key`(UUID)가 필수다. 같은 키로 다시 보내면 처음 응답을 그대로 받는다.

```bash
curl -X POST https://<host>/api/v1/chat \
  -b cookies.txt -H "X-XSRF-TOKEN: $XSRF" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{"prompt":"역률이 왜 떨어졌어?","jobId":null,"deviceId":null,"screen":"control"}'
```

| 상황 | 결과 |
|---|---|
| 키가 없거나 UUID가 아님 | 400 `VALIDATION_FAILED` |
| 본문 칸이 틀림 ([요청 검사](#요청-검사)) | 400 `VALIDATION_FAILED`. 멱등 처리 전에 나므로 저장하지 않는다 |
| 처음 보는 키 | 처리. 성공 · 4xx 응답(상태 · 본문 · `Location`)을 24시간 저장 |
| 같은 키 · 같은 본문 · 끝난 요청 | 저장한 응답 그대로 (4xx도 그대로) |
| 같은 키 · 같은 본문 · 처리 중 | 409 `CONFLICT` + `Retry-After: 1` |
| 같은 키 · 다른 본문 | 409 `IDEMPOTENCY_CONFLICT` |
| 처리가 5xx로 실패 | 키를 지운다 → 같은 키로 다시 시도할 수 있다 |

**언제 새 키를 만드나:** 사용자가 버튼을 새로 누르면 새 키를 만든다. 같은 키는 네트워크 재전송(응답을 못 받았을 때 · 5xx · 409 처리 중)에만 쓴다. 같은 키는 4xx 응답도 24시간 그대로 다시 주기 때문이다. 예를 들어 E4가 409 `DEVICE_OFFLINE`을 받은 뒤 같은 키로 다시 보내면, 설비가 다시 붙은 뒤에도 계속 409 `DEVICE_OFFLINE`이 온다.

- 키 범위: 사용자 · 키 · 메서드 · 경로별(`{userId}#{키}#{메서드}#{경로}`, 경로는 `/api/…` 전체). 다른 사용자가 같은 키를 써도 섞이지 않는다.
- 본문 비교: 요청 record를 JSON으로 바꾸고 칸 이름순으로 정렬한 글의 SHA-256. 칸 순서가 달라도 같은 본문이다. 계약 밖 칸은 record에 없으므로 해시에 들어가지 않는다(계약 밖 칸만 다른 두 요청은 같은 본문이다).
- 작업은 끝났는데 응답 저장만 실패하면 키를 지우지 않는다(한 번 더 실행되지 않게). 그 키는 TTL(24시간)까지 409 처리 중을 준다. 4xx 응답 저장이 실패하면 키를 지워 다시 검사받게 한다.
- 코드: 서비스 쪽 `common/IdempotencyService.run(Key, body, Supplier<StoredResponse>)`, 웹 쪽 `common.web/IdempotentRequests`(헤더에서 키를 만들고 결과를 응답으로 바꿈, 저장한 4xx에는 `application/problem+json`).
- 저장소: `autobridge_idempotency` ([data-model.md](data-model.md)).

## 오래 걸리는 일 (202)

30초 넘게 걸릴 수 있는 일은 바로 202를 돌려주고 작업으로 진행한다.

```http
HTTP/1.1 202 Accepted
Location: /api/v1/jobs/job_01JD3R0A2B3C4D5E6F7G8H9J0K
Content-Type: application/json

{"jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K", "status": "queued"}
```

202를 주는 API: A4(연동) · C5(고장 시험) · E1(대화) · E6(진단). 진행은 A5 `GET /api/v1/jobs/{jobId}`로 본다.

## 조회 주기

화면이 주기적으로 다시 부르는 API의 권장 주기다.

| API | 주기 |
|---|---|
| A5 작업 진행 | 2초 |
| A7 작업 목록 | 5초 |
| C1 설비 목록 | 10초 |
| C2 최신 값 | 1초 |
| E3 제어 요청 | 5초 (실행 중인 요청이 있으면 2초) |
| E5 알림 | 10초 |

## 바깥 호출 시간 한도

| 대상 | 시간 한도 | 실패 응답 |
|---|---|---|
| AWS SDK (DynamoDB · S3 · IoT · Step Functions) | 연결 2초 · 소켓 5초 · 시도 5초 · 호출 전체 15초, 재시도는 SDK 기본 | 500 `INTERNAL` |
| ai-api I1 · I2 · I4 · I6 | 읽기 22초 (연결 2초) | 504 `UPSTREAM_TIMEOUT` / 그 밖은 [ai-api 오류 규칙](#ai-api에서-넘어오는-오류) |
| ai-api I5 | 읽기 17초 | 같음 |
| ai-api I3 · I7 (202를 주는 시작 호출) | 3초 | 같음 |
| Step Functions `StartExecution` (A4 · C5 운영) | AWS SDK 한도 | 502 `UPSTREAM_AI_FAILED` |
| 로컬 게이트웨이 Shadow (`/local/shadow`) | 연결 2초 · 읽기 3초 | 500 `INTERNAL` |
| 상태 확인 `downstream`의 항목마다 | `AUTOBRIDGE_HEALTH_TIMEOUT` (기본 2초) | 그 항목 DOWN → 503 |

- ai-api 호출(Bedrock 비용이 드는 호출)은 자동 재시도하지 않는다.
- ai-api · 게이트웨이 HTTP 호출은 HTTP/1.1로 고정한다. 기본(HTTP/2)은 `http://` 주소에 h2c 업그레이드를 보내 uvicorn 서버가 본문 있는 요청을 끊는다.
