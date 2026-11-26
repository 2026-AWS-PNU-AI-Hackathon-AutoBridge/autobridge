# 의존하는 API와 계약

frontend가 다른 구성 요소에 기대하는 것을 적는다. 칸 단위 정의는 계약 원본 [`openapi.public.json`](../contracts/openapi.public.json)을 본다. 계약 규칙은 [계약 문서](../contracts/README.md), API를 제공하는 쪽은 [backend](../backend/README.md)에 있다.

## 계약 파일과 생성 타입

| 파일 | 쓰는 곳 |
|---|---|
| [`openapi.public.json`](../contracts/openapi.public.json) | `pnpm gen:api` → [`src/types/schema.d.ts`](../../frontend/src/types/schema.d.ts), 계약 시험, 시험 더블 경로 |
| [`examples.json`](../contracts/examples.json) | 시험 더블 응답(`public.<operationId>`), 계약 시험 |

- 계약 폴더는 `CONTRACTS_DIR`(기본 `../docs/contracts`)이다. 코드 · 시험은 `@contracts/*` 별칭(`vite.config.ts`, `tsconfig.node.json`)으로 읽는다.
- `src/types/schema.d.ts`는 손으로 고치지 않는다. 계약이 바뀌면 `pnpm gen:api`로 다시 만들고 함께 커밋한다. CI는 다시 만들어 차이가 없는지 확인한다.
- 화면 코드는 `src/types/api.ts`의 별칭(`Job`, `Problem`, `Me` …)과 `Schema<'이름'>`으로 타입을 쓴다. 계약이 이름을 붙이지 않은 하위 객체(`ReviewChanges` = B2 `changes`)와 칸을 정하지 않은 객체(`ChatResult`)도 여기에 둔다.

## 연결 방식

| 항목 | 기대하는 것 |
|---|---|
| 주소 | 화면과 같은 출처의 `/api`(`VITE_API_BASE`). 개발 서버는 `/api`를 `http://localhost:8080`으로 프록시한다 |
| 세션 | httpOnly 쿠키 `AB_SESSION`(계약 `securitySchemes.session`). 요청은 `credentials: 'same-origin'` |
| CSRF | 서버가 JS로 읽을 수 있는 쿠키 `XSRF-TOKEN`을 준다. 화면은 모든 쓰기 요청(POST · PUT)에 그 값을 `X-XSRF-TOKEN` 헤더로 보낸다 |
| 요청 ID | 모든 요청에 `X-Request-Id`(UUID). 오류 응답의 Problem `requestId` 또는 응답 헤더 `X-Request-Id`를 화면에 보인다 |
| 멱등 키 | 계약이 `Idempotency-Key`를 정한 쓰기(A4 · B3 · C5 · E1 · E4 · E6 · E7 · F4)에 사용자 동작마다 키 하나. 같은 동작을 다시 보낼 때는 같은 키 |
| 실패 응답 | RFC 9457 Problem, `Content-Type: application/problem+json`, 칸 `code` · `title` · `detail` · `requestId`. 이 형식이 아니면 상태 코드로만 문장을 고른다 |
| 다시 시도 신호 | 429 또는 409(`code: CONFLICT`) + `Retry-After`(초). 0~10초면 멱등 키를 붙인 쓰기를 한 번 더 보낸다 |
| 401 | 세션이 없거나 끝남 — 화면은 로그인 화면으로 간다 |
| 오래 걸리는 일 | `202 { jobId, status }`를 받고 A5를 2초마다 조회한다(A4 · C5 · E1 · E6) |
| 시간 제한 | 한 요청 15초. 넘으면 `timeout` 오류 |

C4 · C6 요청에도 `Idempotency-Key`를 붙인다(계약에는 이 헤더가 없다). C4는 다른 BMS 쓰기처럼 `writeRequest`(`shared/api/write.ts`)로 보내 `Retry-After` 재시도도 같이 한다. C6는 요청마다 새 키를 만들고 자동 재시도를 하지 않는다.

## 화면이 부르는 공개 API

모두 `/api` 뒤 경로다. "멱등"은 화면이 `Idempotency-Key`를 붙이고 `Retry-After` 재시도를 켜는 요청이다. "관리자"는 화면이 `useRole()`로 멤버에게 버튼을 끄는 요청이다.

| ID | 메서드 · 경로 | 멱등 | 쓰는 곳 |
|---|---|---|---|
| A1 | `POST /v1/uploads` | | 연동 요청: 업로드 서명 주소 받기 |
| A2 | `POST /v1/requests/interpret` | | 연동 요청: 요청 해석 · 후보 포인트 · 되묻기 |
| A3 | `POST /v1/voice` | | 연동 요청: 음성을 글자로 |
| A4 | `POST /v1/jobs` | 예 | 연동 시작 · 다시 시작 |
| A5 | `GET /v1/jobs/{jobId}` | | 처리 진행 · 검토(`include=points`) · 위치 지정 · 대화 결과 · 진단 · 고장 주입 결과 |
| A6 | `GET /v1/jobs/{jobId}/trace` | | Agent 수리 기록 · 시험 측정의 최근 수리 기록 |
| A7 | `GET /v1/jobs` | | 작업 목록(셸 · 처리 진행 · 검토 · Agent 기록) |
| B1 | `GET /v1/jobs/{jobId}/points/{pointId}/evidence` | | 검토: 근거 원문 · 쪽 그림 |
| B2 | `POST /v1/jobs/{jobId}/review` | | 검토: 확인 · 수정 |
| B3 | `POST /v1/jobs/{jobId}/approve` | 예 | 검토: 최종 승인(관리자) |
| B4 | `GET /v1/jobs/{jobId}/artifacts` | | 검토: 산출물 목록 · 서명 주소 |
| C1 | `GET /v1/devices` | | 설비 목록 |
| C2 | `GET /v1/devices/{deviceId}/points` | | 설비 최신 값 |
| C3 | `GET /v1/devices/{deviceId}/history` | | 추이 그래프 |
| C4 | `PUT /v1/twin/{deviceId}` | 예(계약 밖 헤더) | 가상 미터 조작(시연) |
| C5 | `POST /v1/devices/{deviceId}/faults` | 예 | 고장 주입 시험 |
| C6 | `PUT /v1/devices/{deviceId}/location` | | 평면 위치 저장 |
| C7 | `GET /v1/twin/{deviceId}` | | 가상 미터 상태 |
| D1 | `GET /v1/tests/summary` | | 시험 측정 · 검사 기록 |
| D2 | `GET /v1/tests/regression` | | 검사 기록(정기 시험 · Agent 평가) |
| E1 | `POST /v1/chat` | 예 | AI 대화 |
| E2 | `GET /v1/devices/{deviceId}/diagnosis` | | 최근 진단 리포트 |
| E3 | `GET /v1/control-requests` | | 제어 제안 · 결과 · 감사 기록 |
| E4 | `POST /v1/control-requests/{requestId}/decision` | 예 | 제어 승인 · 거절(관리자) |
| E5 | `GET /v1/notifications` | | 알림 |
| E6 | `POST /v1/devices/{deviceId}/diagnosis` | 예 | 새 진단 |
| E7 | `POST /v1/devices/{deviceId}/alarm-ack` | 예 | 경보 확인 |
| F1 | `GET /v1/registry` | | 설비 등록부 |
| F2 | `GET /v1/registry/{profileId}` | | 프로파일 상세 · 판 |
| F3 | `POST /v1/devices/identify` | | 장치 자동 인식 |
| F4 | `POST /v1/devices` | 예 | 프로파일로 연결(관리자) |
| G1 | `GET /v1/me` | | 로그인 상태 · 역할 |
| G2 | `POST /v1/auth/logout` | | 로그아웃 |

공개 계약의 모든 operation(33개)을 쓴다. 화면별 주기는 [screens.md](screens.md#화면별-api)에 있다.

### 계약 밖 경로

| 경로 | 쓰는 곳 | 기대하는 것 |
|---|---|---|
| `GET /api/oauth2/authorization/google` | 로그인 버튼(최상위 이동) | backend가 Google OAuth로 보내고, 로그인 뒤 세션 쿠키를 심어 화면(`/`)으로 돌려보낸다 |
| `POST /api/v1/auth/dev-login` | 개발 서버의 개발용 로그인 | backend 로컬 프로필에서만. 본문 `{ "role": "admin" \| "member" }`, `X-XSRF-TOKEN` 헤더. 운영 빌드는 부르지 않는다 |

### 서명 주소(S3)

| 받는 API | 화면이 하는 일 |
|---|---|
| A1 `UploadTicket` | `method` · `uploadUrl` · `headers`를 그대로 써서 파일을 올린다(PDF · XLSX · CSV · 음성 `audio/webm`, 1바이트~30 MB) |
| B1 `pageImageUrl` | 근거 쪽 그림을 `<img>`로 보인다. 9분 동안 다시 받지 않는다 |
| B4 `items[].url` | 산출물을 미리보기 · 받기. 403이면 B4를 다시 받아 한 번 더 |

## 계약이 모양을 정하지 않은 칸

| 칸 | 화면 처리 |
|---|---|
| A5 `result`(E1 대화 작업) | `ChatResult`. `parseChatResult`가 `answer` · `evidence`를 확인하고, 다르면 "답변 형식을 읽지 못했습니다"를 보인다 |
| A5 `error` | 객체에 `title` 문자열이 있으면 실패 사유로 보인다(`jobErrorTitle`) |
| B2 `changes` | `ReviewChanges`(`unit` · `scale` · `wordOrder` · `choice`, 계약 1.8.1의 칸 정의)로 네 칸을 모두 보낸다 |
| C5 결과 | A5 `status` · `repair.attempt`로 검출 · 미검출을 가린다 |

## 계약보다 너그럽게 받는 곳

| 위치 | 계약 | 화면 |
|---|---|---|
| A5 `points` | 필수 | 검토 화면은 칸이 없으면 빈 배열로 본다. 포인트가 필요한 화면만 `include=points`를 붙인다 |
| E2 기록 없음 | 404 `NOT_FOUND` | 404 `NOT_FOUND`(`detail` = `Diagnosis not found`)와 204를 모두 "아직 진단하지 않음"으로 본다 |
| 상태 · 종류 값 | 대부분 문자열(열거값 없음) | 화면은 지금 backend가 보내는 값을 `shared/lib/status.ts`에 모아 두고 그 값으로 분기한다. BMS 화면은 모르는 값이 오면 형식 오류로 멈춘다(C2 측정값 상태는 예외). 새 값을 더하면 `status.ts`도 함께 고친다 |

## 호스팅에 기대하는 것

배포 구성은 [infra](../infra/README.md)가 맡는다. 화면이 제대로 돌려면 다음이 필요하다.

| 항목 | 필요한 것 |
|---|---|
| 라우팅 | 확장자 없는 경로(`/bms`, `/jobs/…` 등)를 `/index.html`로 돌려준다. `/api/*`에는 적용하지 않는다 |
| API 출처 | `/api/*`를 같은 출처에서 backend로 보낸다(쿠키 세션 · CSRF가 같은 출처를 가정) |
| 캐시 | `assets/*`는 오래 캐시하고 지난 배포 파일을 남긴다. `index.html`은 `no-cache` |
| 보안 헤더(CSP) | `script-src 'self'`. React `style` 속성 때문에 `style-src`에 `'unsafe-inline'`. 서명 주소의 데이터 버킷 출처를 `connect-src`(업로드 · 산출물 받기) · `img-src`(근거 쪽 그림)에 허용. `img-src`에 `data:` · `blob:` 허용 |
