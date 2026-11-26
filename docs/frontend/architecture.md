# 설계

## 층과 의존 방향

```text
app  →  features  →  shared  →  types
```

| 층 | 하는 일 | 예 |
|---|---|---|
| `app/` | 라우터 · 공급자 · 인증 가드 · 앱 셸 · 오류 경계. 기능을 조립만 한다 | `router.tsx`, `RequireAuth.tsx`, `AppLayout.tsx`, `AppErrorBoundary.tsx`, `BmsWorkspace.tsx`, `shell/`, `home/IntegrationRequestCard.tsx` |
| `features/<기능>/` | 화면 하나 또는 기능 하나. 밖에는 `index.ts`가 내보낸 것만 보인다 | `request`, `review`, `bms` |
| `shared/` | 기능을 모르는 공통 코드 | `api/`(클라이언트 · 오류 · 조회 훅), `hooks/`, `lib/`, `ui/` |
| `types/` | 계약 타입 | `schema.d.ts`(생성), `api.ts`(별칭) |

거꾸로 가져오기와 기능 사이 import는 `eslint.config.js`의 `import/no-restricted-paths`가 막는다. 자세한 규칙은 [conventions.md](conventions.md#폴더와-의존-방향)에 있다.

### 앱 셸(`app/shell/`)

`AppLayout.tsx`가 아래 조각을 조립한다. 접근성 동작은 [accessibility.md](accessibility.md)에 있다.

| 파일 | 하는 일 |
|---|---|
| `ShellHeader.tsx` | 머리말(로고 · 지금 위치 · 검토 대기 건수 · 새 연동 요청)과 좁은 화면의 메뉴 버튼. `banner` 랜드마크 하나로 묶는다 |
| `Sidebar.tsx` | 왼쪽 주 메뉴(`nav.ts`의 `NAV_ITEMS` · `NAV_GROUPS`)와 프로필 메뉴(로그아웃, `shared/api/useLogout.ts`) |
| `ChatDock.tsx` | 오른쪽 아래 AI 대화 버튼과 대화창(`features/agent-chat`) |
| `RouteAnnouncer.tsx` · `useRouteAnnouncer.ts` | 화면 이동마다 문서 제목을 바꾸고 본문 h1로 포커스를 옮기고 `#route-announcer`로 알린다 |
| `nav.ts` | 메뉴 목록, `screenName`(경로 → 화면 이름), `documentTitle`(`"<화면 이름> · AutoBridge"`) |
| `useMediaQuery.ts` | `NARROW_SCREEN`(`(max-width: 1023px)`)이 맞는지 본다. 좁은 화면이면 사이드바 · 대화창 동작이 바뀐다 |

### 기능 폴더 안 나누기

파일이 많은 기능은 맡은 일로 하위 폴더를 둔다. 화면 컴포넌트(`<이름>Page.tsx`)는 데이터 훅을 부르고 조각을 배치만 한다.

| 기능 | 하위 폴더 · 파일 |
|---|---|
| `request` | `api/`(A1 · A3 · A2 호출, `useInterpretation`), `hooks/`(`useRequestForm` · `useManualUpload` · `useVoiceRequest`), `components/`(칸별 입력 · `FieldError` · `RequestSummary` …), `lib/`(`validation` · `interpretation` · `fileType`) |
| `progress` | `components/`(`JobList` · `JobProgress` · `JobStages` · `NextAction`), `lib/progress.ts`(단계 · 목록 계산) |
| `review` | `api/`(`useEvidence` · `useArtifacts` · `useArtifactPreview` · `useDownloads` · `useReviewMutations`), `components/`(`ReviewWorkspace` · `ReviewTabs` · `PointDetail` · `ApprovalBar` · `ReviewStates`), `tabs/`(매핑 표 · 산출물 미리보기 · 연동 설정서 · 현장 확인 항목), `lib/points.ts` |
| `device-placement` | `components/`(`PlacementPlan` · `PlacementSummary`), `floorMap.ts`(도면 좌표), `pointSummary.ts`(읽기 · 쓰기 포인트 나누기), `placementReading.ts`(C2 값 표시) |
| `registry` | `api/useRegistry.ts`(F1 · F2 · F3 · F4), `components/`(`DiscoveryPanel` · `ProfileList` · `ProfileDetail`), `registryVersion.ts` |
| `bms` | 아래 "BMS 화면 구조" |
| `agent-chat` | `index.tsx`(대화창), `parseChatResult.ts`(E1 대화 작업 결과 확인) |
| `auth` · `privacy` | 로그인 화면 · 개발용 로그인 버튼, 개인정보처리방침 |

### BMS 화면 구조(`features/bms/`)

| 위치 | 하는 일 |
|---|---|
| `BmsContext.tsx` | `BmsProvider`가 화면 상태(서버 데이터 · 선택한 층 · 설비 상세 · 보기 전환)를 한 번 만들고, 보기와 패널은 `useBms()`로 꺼내 쓴다 |
| `api/bms.ts` | BMS가 부르는 계약 API 함수. 쓰기는 모두 `shared/api/write.ts`의 `writeRequest`로 보낸다 |
| `api/queries.ts` | React Query 조회 훅(`useBmsDevices` · `useDeviceReadings` · `useDeviceHistory` · `useTwinTarget` · `useNotificationFeed` · `useAgentJobs` · `useJobTrace` · `useTestSummary` · `useRegression` …). 키는 `shared/api/client.ts`의 `queryKeys`를 쓴다 |
| `model/*.ts` | 계약 응답(생성 타입) → 화면 모델 변환. `devices`(C1 · C2 · C3 · E7) · `control`(E3 · E4) · `diagnosis`(E2) · `jobs`(A7 · A6 · A5) · `tests`(D1 · D2 · E5) · `twin`(C4 · C7). 공통 검사는 `model/check.ts` |
| `hooks/` | 화면 상태 훅: `useBuildingData`(C1 · 건물 C2 · 경보 · 제어 · 연결 상태) · `useFloorView`(선택한 층) · `useDeviceDetail`(설비 상세) · `useBmsNavigation`(보기 · 층 · 설비 이동) · `useConnection`(연결 상태 줄) · `useControlRequests` · `useDiagnosisPolling` · `useFaultJobPolling` · `useReadingHistory` 등 |
| `views/` | 보기 단위 배치: `MonitorView` · `MonitorAside` · `FloorCards` · `ControlView` |
| `components/` | 패널 · 그래프 · 3D 건물. 시험 측정 대시보드 그래프는 `components/test-dashboard/`에 패널마다 파일 하나다 |
| `audit/` · `diagnosis/` · `simulation/` · `testing/` | 이 탭의 화면 기록 저장소(`audit-store` · `diagnosis-store` · `sim-store` · `test-runner`)와 시연 · 진단 · 시험 측정 처리(`simulation/sim-service.ts` 등) |
| `session.ts` | 로그아웃 · 세션 만료 때 위 저장소를 비운다(`resetSession`) |

## 상태를 두는 곳

| 상태 | 위치 |
|---|---|
| 서버 데이터(작업 · 설비 · 측정값 · 제어 제안 · 알림 · 등록부 …) | TanStack Query 캐시. 키는 `shared/api/client.ts`의 `queryKeys`에서만 만든다. 연동 화면과 BMS 화면이 같은 키를 써서, 한쪽의 무효화(예: B3 승인 뒤 설비 목록)가 다른 쪽에도 바로 보인다 |
| BMS 화면 상태(선택한 층 · 열린 설비 · 경보 목록 · 측정값 추이) | `BmsContext`의 훅들(`features/bms/hooks`) |
| 이 탭의 화면 기록(감사 기록 · 진단 작업 · 시연 설정 · 시험 측정 실행) | `features/bms`의 모듈 저장소. 앱 셸이 내려가면(로그아웃 · 세션 만료) `resetBmsSession`으로 비운다 |
| 공유하거나 새로고침해도 남아야 하는 선택(설비 · 층 · 검토 탭 · 필터) | URL 경로 · 검색 파라미터([screens.md](screens.md#주소-검색-파라미터)) |
| 화면 취향(자동 갱신 켬/끔, 3D/2D 보기) | `localStorage`(`bms.autoRefresh`, `bms.buildingView`). 막혀 있으면 메모리에만 둔다 |
| Google 로그인 뒤 돌아갈 주소 | `sessionStorage`(`shared/lib/authNext.ts`의 `rememberNext` · `takeNext`) |
| 위치 지정 초안 | `sessionStorage`(`shared/lib/devicePlacement.ts`) |
| 지연 로드 실패 뒤 새로고침 시각 | `sessionStorage`(`autobridge.chunk-reload`, 오류 경계) |

토큰 · 세션 값은 브라우저 저장소에 두지 않는다. 세션은 httpOnly 쿠키다.

## API 클라이언트

[`shared/api/client.ts`](../../frontend/src/shared/api/client.ts)가 유일한 클라이언트다.

- `openapi-fetch`에 계약 타입(`paths`)을 붙인다. `baseUrl`은 `VITE_API_BASE`(기본 `/api`, 계약 `servers.url`)이고 경로는 생성 타입 그대로 `/v1/…`로 쓴다. 경로 · 파라미터 · 본문 · 응답이 타입으로 확인된다.
- `credentials: 'same-origin'` — 같은 출처의 세션 쿠키만 보낸다.
- 모든 호출은 `request()`로 감싼다. 성공 응답의 HTTP 상태가 필요하면(예: 200과 204 구분) `requestWithStatus()`를 쓴다.
- 미들웨어가 모든 요청에 `X-Request-Id`(새 UUID)를 붙인다.
- 쓰기 요청은 `writeHeaders()`로 `X-XSRF-TOKEN`을, `writeHeaders(key)`로 `Idempotency-Key`까지 넣는다. CSRF 쿠키가 아직 없으면 빈 헤더를 보내지 않는다.
- [`shared/api/write.ts`](../../frontend/src/shared/api/write.ts)의 `writeRequest`는 CSRF · `Idempotency-Key` 헤더를 만들고 `idempotent: true`로 보낸다. BMS 쓰기(`features/bms/api/bms.ts`)가 이 함수 하나로 보낸다.
- `Idempotency-Key`는 사용자 동작 한 번에 키 하나다. `shared/hooks/useIdempotencyKey.ts`의 `useIdempotencyKey`가 키를 쥐고 있어, `get()`은 같은 키를 주고 `reset()` 뒤에는 새 키를 준다. 실패해서 다시 보낼 때는 같은 키를 쓰고, 성공하거나 입력 · 결정이 바뀌면 새 키를 만든다.
- A4 쓰기는 연동 요청과 처리 진행(다시 실행)이 함께 쓰므로 `shared/api/queries/useCreateJob.ts`에 둔다. 로그아웃(G2)은 `shared/api/useLogout.ts`다.
- 서명 주소(S3) 업로드 · 받기와 개발용 로그인만 클라이언트를 거치지 않는다. 업로드는 진행률 때문에 `XMLHttpRequest`, 받기와 개발용 로그인은 `fetch`를 쓴다.

헤더 · 경로 전체 목록은 [api.md](api.md)에 있다.

### 계약 문자열 상수(`shared/lib/status.ts`)

계약 1.8.0부터 상태 · 종류 · 위험도 · 역할 칸이 enum이다. [`shared/lib/status.ts`](../../frontend/src/shared/lib/status.ts)가 타입을 생성 타입에서 꺼내 한곳에서 내보내고, 값을 하나씩 돌아야 하는 곳(검사 · 표)을 위해 같은 값을 배열로도 둔다. 배열은 `exhaustive`로 생성 타입과 맞춰 두어 계약에 값이 늘거나 줄면 이 파일에서 타입 오류가 난다.

| 상수 | 값 |
|---|---|
| `JOB_STATUSES` | `queued` · `running` · `repairing` · `review` · `needs_human` · `approved` · `done` · `failed` |
| `ACTIVE_JOB_STATUSES` | `queued` · `running` · `repairing` (진행을 계속 조회한다) |
| `TERMINAL_JOB_STATUSES` | `review` · `needs_human` · `approved` · `done` · `failed` (진행 조회를 멈춘다) |
| `JOB_TYPES` | `integration` · `chat` · `diagnosis` · `fault_test` |
| `DEVICE_STATUSES` | `online` · `delayed` · `alarm` · `offline` |
| `READING_STATUSES` | `ok` · `out_of_range` (C2 게이트웨이 판정. 설비 연결 상태는 C1 `status`) |
| `CONTROL_STATUSES` | `pending` · `approved` · `executing` · `done` · `failed` · `rejected` |
| `RISK_LEVELS` | `low` · `medium` · `high` |
| `NOTIFICATION_TYPES` | `alarm` · `approval` · `job_done` · `job_failed` · `control_approved` · `control_rejected` |
| `Role` | `admin` · `member` (G1, 타입만) |

작업 상태를 다루는 작은 함수는 따로 둔다. `shared/lib/jobStatus.ts`(`isTerminal` · `jobErrorTitle`), `shared/lib/jobSteps.ts`(단계 이름 `STEP_LABEL` · `stepLabel`, `isFailedJob` · `isApprovedJob`)다.

### 응답 모양 확인

응답의 칸 이름 · 숫자 · 배열 모양은 생성 타입이 정한다. 화면은 enum 칸(상태 · 종류, 실행 중에는 서버가 모르는 값을 보낼 수 있음)과 계약이 칸을 정하지 않은 객체만 그리기 전에 확인한다. 모르는 값이 오면 값을 지어내지 않고 형식 오류(`ApiError` `kind: 'format'`)로 멈춘다.

| 위치 | 대상 |
|---|---|
| `features/bms/model/*.ts`(`model/check.ts`의 `known` · `epochMs`) | BMS 화면이 쓰는 C · D · E · A5 · A6 · A7 응답. 생성 타입 → 화면 모델로 한 번 바꾼다 |
| `features/agent-chat/parseChatResult.ts` | E1 대화 작업의 A5 `result` |
| `shared/lib/jobStatus.ts`의 `jobErrorTitle` | A5 `error`(객체에 `title` 문자열이 있을 때만 실패 사유로 보인다) |
| `shared/lib/guards.ts` | 계약 밖 값(응답의 자유 칸 · 저장소 값)을 읽는 작은 검사(`isObject` · `nonEmptyText` · `finiteNumber` · `arrayOrEmpty`) |

C2 측정값 판정(`ok` · `out_of_range`)은 게이트웨이의 값 판정이라 확인하지 않고 값을 그대로 보인다(`features/bms/model/devices.ts`).

## 오류 처리

### ApiError

`request()`는 실패를 모두 [`ApiError`](../../frontend/src/shared/api/errors.ts)로 바꾼다. 호출한 쪽이 취소하면 `AbortError`를 그대로 던진다. 이 오류는 화면에 알리지 않는다. 직접 `try`로 받는 곳(예: 시연 동작 `useSimulationActions`)은 `shared/lib/abort.ts`의 `isAbortError`로 거른다.

| `kind` | 언제 | 화면 문장 |
|---|---|---|
| `http` | 서버가 오류 상태를 돌려줌 | 아래 "문장 고르는 순서" |
| `network` | 서버에 닿지 못함 | 서버에 연결하지 못했습니다. 네트워크를 확인하고 잠시 뒤 다시 시도해 주세요. |
| `timeout` | 15초 안에 응답이 없음 | 서버 응답이 늦어지고 있습니다. 잠시 뒤 다시 시도해 주세요. |
| `format` | 성공 상태인데 본문이 JSON이 아님(예: 경로를 못 찾아 `index.html`이 옴), 화면 모델 변환이 값을 거부 | 서버 응답을 읽지 못했습니다. 잠시 뒤 다시 시도해 주세요. |
| `config` | 요청을 보낼 수 없는 코드 조건 | 요청을 보내지 못했습니다. |

`ApiError`에는 `status` · `code` · `title` · `detail` · `requestId`가 있다. 화면에는 `message`(사용자 문장)와 요청 ID만 보이고, `detail`(원인)은 개발 빌드 콘솔에만 `[api]`로 남긴다. 화면 문장에 API ID · 경로 · 설정 이름을 쓰지 않는다.

### 문장 고르는 순서(`kind: 'http'`)

응답 `Content-Type`이 `application/problem+json`일 때만 Problem 칸(`code` · `title` · `detail` · `requestId`)을 읽는다.

1. 계약 Problem `code`별 문장

   | `code` | 문장 |
   |---|---|
   | `COMMAND_NOT_ALLOWED` | 이 설비에서 허용되지 않은 명령이라 실행하지 않았습니다. |
   | `NOT_APPROVED` | 승인되지 않은 제어 요청이라 실행할 수 없습니다. |
   | `DEVICE_OFFLINE` | 설비 통신이 끊겨 요청을 처리할 수 없습니다. |
   | `REVIEW_NOT_DONE` | 확인이 필요한 항목이 남아 있습니다. |
   | `IDEMPOTENCY_CONFLICT` | 같은 요청이 다른 내용으로 이미 처리되었습니다. 다시 시도해 주세요. |

2. 서버가 준 Problem `title`
3. 상태 코드별 문장

   | 상태 | 문장 |
   |---|---|
   | 400 | 입력이 올바르지 않습니다. |
   | 401 | 로그인이 필요합니다. |
   | 403 | 이 작업을 할 권한이 없습니다. |
   | 404 | 대상을 찾을 수 없습니다. |
   | 409 | 그사이 내용이 바뀌었습니다. 새로 불러온 뒤 다시 시도해 주세요. |
   | 429 | 요청이 많습니다. 잠시 뒤 다시 시도해 주세요. |
   | 503 | 서비스를 잠시 쓸 수 없습니다. 잠시 뒤 다시 시도해 주세요. |
   | 그 밖의 5xx | 서버 오류가 발생했습니다. 잠시 뒤 다시 시도해 주세요. |
   | 그 밖 | 요청을 처리하지 못했습니다. |

요청 ID는 Problem `requestId`, 없으면 응답 헤더 `X-Request-Id`를 쓴다.

### 재시도

| 경우 | 동작 |
|---|---|
| 조회(`useQuery`) | 일시 오류(`network` · `timeout` · 5xx)만 두 번까지 다시 시도(`retryQuery`). 4xx는 다시 시도하지 않는다 |
| G1 | 다시 시도하지 않는다(401이면 바로 로그인 화면) |
| 쓰기(`useMutation`) | 자동 재시도 없음 |
| `idempotent: true`인 쓰기가 429 또는 409(`code: CONFLICT`)를 받고 `Retry-After`가 0~10초 | 그만큼 기다렸다가 같은 키로 한 번 더 보낸다 |
| 사용자가 "다시 시도" | 같은 동작이면 같은 `Idempotency-Key`로 보낸다 |

자동으로 다시 묻는 조회가 실패하면 React Query는 재시도마다 오류를 지웠다가 다시 낸다. 그대로 그리면 오류 상자(`role="alert"`)가 생겼다 사라지기를 되풀이해 화면 낭독기가 같은 경고를 계속 읽는다. 처리 진행 · 검토 화면은 `shared/hooks/useStickyError.ts`의 `useStickyError`로 처음 오류를 성공할 때까지 붙잡아 둔다.

### 상태 · 코드별 화면 처리

| 응답 | 화면 |
|---|---|
| 아무 API의 401 | `autobridge:unauthorized` 이벤트 → `RequireAuth`가 `/login?next=<지금 주소>`로 보낸다. 로그인 화면이 뜨면 앞 세션의 Query 캐시를 지운다 |
| G1 401 | 같은 방식으로 로그인 화면. G1의 그 밖 오류는 오류 상자와 "다시 시도" |
| C2 404 | 그 설비만 "수신 대기"(아직 측정값 없음). 같은 층의 다른 설비는 그대로 보인다 |
| E2 404 `NOT_FOUND`(`detail` = `Diagnosis not found`) 또는 204 | "아직 진단하지 않음". 설비가 없는 404는 오류로 보인다 |
| C7 409 | 가상 미터가 아님 — 목표 전압을 비워 두고(`useTwinTarget`이 `null`), 시연 설정 복원에서 건너뛴다 |
| A6 404 | 수리 기록이 없는 작업 — 최근 수리 기록 찾기에서 건너뛴다 |
| A5 4xx | 진행 조회(2초)를 멈춘다 |
| E4 403 | 결정 실패 문장에 "관리자만 승인 · 거절할 수 있습니다. 관리자에게 요청하세요."를 붙인다 |
| 서명 주소 403(만료) | B4를 다시 받아 같은 파일 이름의 새 주소로 한 번 더 받는다 |
| 업로드 실패 · 끊김 · 중단 | 업로드 영역에 오류 문장을 보이고 다시 고를 수 있게 둔다 |

### 렌더 오류 · 로딩 · 빈 상태

| 경우 | 화면 |
|---|---|
| 렌더 중 예외 | 오류 경계(`app/AppErrorBoundary`)가 안내와 "다시 시도" · "새로고침"을 보인다. 본문 경계는 주소가 바뀌면 비운다 |
| 지연 청크를 못 받음(배포 직후 등) | 한 번 새로고침한다. 같은 탭에서 1분 안에 다시 실패하면 새로고침 안내를 보인다 |
| API 오류 | `shared/ui`의 `ErrorBox`가 `ApiError.message`와 요청 ID, "다시 시도"를 보인다. `tabIndex=-1`이라 실패 뒤 포커스를 받을 수 있다 |
| 로딩 · 빈 데이터 | 스켈레톤 · 안내 문장. 값이 없으면 "수신 대기" · "측정 전"으로 두고 숫자를 지어내지 않는다 |

## 조회 주기

화면별 주기는 [screens.md](screens.md#화면별-api)에 있다. 공통 규칙:

- 주기 조회는 모두 React Query `refetchInterval`로 한다. 따로 만든 타이머 훅은 없다.
- 탭이 숨겨지면 주기 조회를 건너뛴다(`refetchIntervalInBackground` 기본값). 창으로 돌아와도 바로 다시 부르지 않고(`app/providers.tsx`의 `refetchOnWindowFocus: false`) 다음 주기 차례에 부른다.
- 앞 요청이 아직 끝나지 않았으면 React Query가 새 요청을 보내지 않고 그 요청을 그대로 쓴다.
- C2는 설비마다 따로 부르므로 한 번에 4개까지만 보낸다(`shared/api/queries`의 `READING_CONCURRENCY`).
- 마지막 수신이 5초를 넘으면 "지연", 15초를 넘으면 "끊김"으로 보인다(`features/bms/freshness.ts`).
- A5 진행 조회(`useJob`)는 `TERMINAL_JOB_STATUSES`가 되거나 4xx로 실패하면 멈춘다.

## 로그인 · 권한

- `/login`의 Google 버튼은 `VITE_API_BASE` + `/oauth2/authorization/google`로 최상위 이동한다. 로그인 전에 보던 주소는 `rememberNext`가 `sessionStorage`에 적어 두고, 로그인 뒤 처음 G1이 성공하면 `RequireAuth`가 `takeNext`로 꺼내 그 주소로 돌려보낸다. 주소는 `shared/lib/safeUrl.ts`의 `safeNext`로 같은 사이트 경로(`/`로 시작, `//` · `\` 거부)만 받는다.
- 서버가 준 링크 주소는 `safeHttpUrl`로 `http(s)`만 그린다.
- 세션은 httpOnly 쿠키(계약 `securitySchemes.session`: `AB_SESSION`)다. CSRF 토큰은 JS가 읽는 쿠키 `XSRF-TOKEN`에서 꺼내 `X-XSRF-TOKEN` 헤더로 보낸다.
- 관리자 전용 쓰기(B3 검토 최종 승인 · E4 제어 승인 · 거절 · F4 등록부 연결)는 `useRole()`(`shared/api/queries`)의 `isAdmin`이 참일 때만 버튼을 켠다. 역할을 아직 모르면(조회 중 · 실패) `isAdmin`은 거짓이다. 멤버에게는 버튼을 끄고 이유를 글로 보인다. 최종 판단은 서버가 한다. 목록은 [screens.md](screens.md#관리자-동작)에 있다.
- 로그아웃(G2, `useLogout`)은 세션만 끝낸다. 화면 캐시는 로그인 화면이 뜰 때 지운다.

## 화면 · 스타일

- 디자인은 하나다. 색 · 모양 토큰은 `styles/tokens.css`(셸 밖)와 `features/bms/components/bms.module.css`의 `.themeScope`(셸 안, `--bms-*`)에 있다. 값을 직접 쓰지 않고 토큰을 쓴다.
- 상태는 색 · 모양 · 글자를 함께 쓴다. 1초마다 바뀌는 측정값은 알림 영역에 넣지 않는다. 자세한 약속과 시험 방법은 [accessibility.md](accessibility.md)에 있다.
- 대시보드는 1초 층 조회로 자주 다시 그려진다. 무거운 자식(3D 건물)은 `memo`와 고정 콜백으로 다시 그리지 않는다.
- 3D(three)는 BMS 묶음 안에서도 한 번 더 지연 로드해, 첫 화면 JS를 gzip 300 KiB 안에 둔다(`pnpm size`). 건물 그림이 화면에 들어올 때 3D 묶음을 불러온다.
