# 화면 · 라우트

라우터는 [`src/app/router.tsx`](../../frontend/src/app/router.tsx), 메뉴와 화면 이름은 [`src/app/shell/nav.ts`](../../frontend/src/app/shell/nav.ts)에 있다. API는 계약 operationId(A1 … G2)로 적는다. 경로 · 메서드는 [api.md](api.md#화면이-부르는-공개-api)에 있다.

## 권한 표기

| 표기 | 뜻 |
|---|---|
| 공개 | 로그인 없이 열린다 |
| 로그인 | `RequireAuth`가 G1을 먼저 부른다. 401이면 `/login?next=<지금 주소>`로 보낸다 |
| 관리자 동작 | `useRole()`의 `isAdmin`(G1 `role === 'admin'`)일 때만 버튼을 켠다. 멤버에게는 버튼을 끄고 이유를 보인다. 최종 판단은 서버가 한다 |

## 라우트 목록

화면 이름은 문서 제목(`"<화면 이름> · AutoBridge"`)과 화면 이동 알림에 쓰는 이름(`screenName`)이다.

| 경로 | 화면 이름 | 내용 | 권한 | 코드 |
|---|---|---|---|---|
| `/login` | 로그인 | Google · 개발용 로그인 | 공개 | `features/auth` |
| `/privacy` | 개인정보처리방침 | | 공개 | `features/privacy` |
| `/` | 운영 대시보드 | 건물 전체 현황, 연동 요청 카드 | 로그인 | `app/BmsWorkspace` → `features/bms`, `app/home/IntegrationRequestCard` |
| `/bms` | BMS 현황 | 3D 건물 · 층 평면 · 설비 상세 | 로그인 | `features/bms` |
| `/control` | 진단 · 제어 | 승인 대기 · 설비 진단 · 감사 기록 · 경보 · 시연 탭 | 로그인, 승인 · 거절은 관리자 동작 | `features/bms` |
| `/tests` | 시험 측정 | 연결 점검 · 시험 측정 대시보드 | 로그인 | `features/bms` |
| `/records` | 검사 기록 | 서버 시험 요약 · 정기 시험 · Agent 평가 | 로그인 | `features/bms` |
| `/agent`, `/agent/:jobId` | Agent 기록, Agent 기록 상세 | Agent 수리 기록 | 로그인 | `features/bms` |
| `/request` | 연동 요청 | 매뉴얼 · 음성 업로드, 요청 해석, 접속 정보 | 로그인 | `features/request` |
| `/jobs`, `/jobs/:jobId` | 처리 진행, 작업 진행 상세 | 작업 목록 · 작업 하나 | 로그인 | `features/progress` |
| `/review`, `/jobs/:jobId/review` | 검토 · 승인 | 검토 · 승인 · 산출물 | 로그인, 승인은 관리자 동작 | `features/review` |
| `/jobs/:jobId/complete` | 연동 완료 · 위치 지정 | 연동한 설비의 평면 위치 지정 | 로그인 | `features/device-placement` |
| `/registry`, `/registry/:profileId` | 설비 등록부, 설비 등록부 상세 | 등록부 · 장치 인식 · 프로파일로 연결 | 로그인, 연결은 관리자 동작 | `features/registry` |
| `*` | 페이지를 찾을 수 없음 | | 로그인 | `app/router.tsx` |

- 건물 운영 화면(`/`, `/bms`, `/control`, `/tests`, `/records`, `/agent`)은 하나의 레이아웃 라우트(`BmsWorkspace`)가 대시보드를 계속 띄워 두고 주소에 맞춰 보기만 바꾼다. 메뉴를 옮겨도 경보 · 추이 · 시연 설정 · 제어 대기열 상태가 남는다.
- 화면 묶음은 `React.lazy`로 나눠 처음 열 때 받는다.

### 주소 검색 파라미터

| 경로 | 파라미터 | 뜻 |
|---|---|---|
| `/login` | `next` | 로그인 뒤 돌아갈 같은 사이트 경로(`safeNext`: `/`로 시작, `//` · `\` 거부). 값이 있으면 다시 로그인하면 돌아간다고 알린다 |
| `/bms` | `device`, `floor` | 그 설비 상세를 연다 |
| `/bms` | `new=1`, `device`, `floor`, `x`, `y` | 방금 위치를 정한 설비를 평면에 새 핀으로 보인다(상세는 열지 않음) |
| `/review`, `/jobs/:jobId/review` | `tab` | 검토 탭 번호(0 매핑 표 · 1 산출물 미리보기 · 2 연동 설정서 · 3 현장 확인 항목). 이상한 값이면 첫 탭 |
| `/review`, `/jobs/:jobId/review` | `filter` | 매핑 표 필터(`all` · `review` · `requested` · `recommended` · `unclassified`) |
| `/review`, `/jobs/:jobId/review` | `point`, `file` | 연 포인트 · 미리보기 파일 |

등록부 프로파일의 판(F2 `version`)은 주소가 아니라 화면 안 선택 상자로 고른다.

## 공통(로그인한 모든 화면)

앱 셸(`AppLayout`)이 머리말 · 왼쪽 메뉴 · 본문 · 오른쪽 AI 대화 창을 그린다.

| 무엇 | API | 주기 |
|---|---|---|
| 로그인 상태 · 이름 · 역할 | G1 | 한 번(60초 동안 새로 부르지 않음), 재시도 없음 |
| 메뉴 · 머리말의 검토 대기 수 | A7 `type=integration&limit=100` | 5초 |
| 로그아웃 | G2 | 동작할 때 |
| AI 대화 창 | E1 → A5 | E1은 보낼 때, A5는 2초(끝난 상태가 되면 멈춤) |

## 화면별 API

모든 주기 조회는 탭이 숨겨지면 건너뛴다([architecture.md](architecture.md#조회-주기)).

### 건물 운영(`BmsWorkspace`)

대시보드가 떠 있는 동안(위 6개 경로 어디서든) 공통으로 도는 것:

| 무엇 | API | 주기 · 멈추는 조건 |
|---|---|---|
| 설비 목록 | C1 | 10초, 시연 설정이 하나라도 걸려 있으면 3초. 자동 갱신을 끄면 멈춤 |
| 건물 전체 최신 값 | C2(설비마다, 한 번에 4개까지) | C1과 같은 주기. 자동 갱신을 끄면 멈춤 |
| 선택한 층의 최신 값 | C2(층의 설비마다) | 1초. 설비 상세를 열거나 자동 갱신을 끄면 멈춤 |
| 제어 제안 · 감사 기록 | E3 | 5초, 승인되어 실행 대기 중인 것이 있으면 2초 |
| 알림 | E5 `since=<마지막 받은 시각>` | 10초(최근 50개를 쌓아 둔다) |
| 진행 중인 진단 작업 | A5 | 2초 |
| 고장 주입 시험 결과 | A5 | 2초(결과가 나오거나 10분 지나면 멈춤) |

보기별로 더 부르는 것:

| 경로 | 동작 · 데이터 | API |
|---|---|---|
| `/` | 건물 전체 현황, 연동 요청 카드 | (공통) + A7 |
| `/bms` | 설비 상세 실시간 값 | C2, 2초(2 · 5 · 10초 선택, 일시정지 가능) |
| `/bms` | 설비 상세 그래프 첫 기록 | C3 `point=volt\|curr\|power_kw\|energy_kwh`, `range=30m`, 설비를 열 때 한 번 |
| `/control` 설비 진단 · 경보 · 시연 | 경보 확인 | E7 |
| `/control` 승인 대기 | 승인 · 거절(관리자 동작) | E4 |
| `/control` 설비 진단 | 최근 진단 리포트 · 새 진단 | E2, E6 → A5 |
| `/control` 경보 · 시연 | 가상 미터 조작, 적용 중인 설정 복원(설비마다, 409는 가상 미터가 아니라 건너뜀) | C4, C7 |
| `/control` 경보 · 시연 | 고장 주입 시험 | C5 → A5 |
| `/tests` | 가상 현장 실시간 전압(층마다 한 대씩 최대 3대) | C2, 1초 |
| `/tests` | 실측 · 목표 전압 비교 | C3 `volt` `30m` · C7, 30초 |
| `/tests` | 역률 보고 | C3 `pf` `24h`, E5 |
| `/tests` | 시험 분석 · 최근 수리 기록 | D1, A7 `limit=50` → A6 |
| `/records` | 서버 시험 요약 · 정기 시험 · Agent 평가 | D1, D2 |
| `/agent`, `/agent/:jobId` | 작업 목록 · 단계 기록 | A7, A6 |

### 설비 연동

| 경로 | 동작 · 데이터 | API | 주기 |
|---|---|---|---|
| `/request` | 기존 설비 목록 | C1 `site=main` | 10초 |
| `/request` | 매뉴얼 · 음성 업로드 | A1 → 받은 서명 주소로 `PUT`(진행률 표시) | 동작할 때 |
| `/request` | 음성을 글자로 | A3 | 동작할 때 |
| `/request` | 요청 해석 · 후보 포인트 · 되묻기 | A2 | 요청 문장을 확정할 때(30초 동안 같은 입력 재사용) |
| `/request` | 연동 시작 | A4(`useCreateJob`) | 동작할 때 |
| `/jobs` | 작업 목록 | A7 | 5초 |
| `/jobs/:jobId` | 작업 진행 | A5 | 2초, 끝난 상태 또는 4xx면 멈춤 |
| `/jobs/:jobId` | 다시 시작 | A4(`useCreateJob`) | 동작할 때 |
| `/review`, `/jobs/:jobId/review` | 작업 목록 · 포인트 | A7, A5 `include=points` | A7 5초 |
| `/jobs/:jobId/review` | 근거 원문 · 쪽 그림 | B1 | 포인트를 열 때, 9분 동안 재사용(서명 주소 유효 10분) |
| `/jobs/:jobId/review` | 확인 · 수정 | B2 | 동작할 때 |
| `/jobs/:jobId/review` | 최종 승인(관리자 동작) | B3 | 동작할 때 |
| `/jobs/:jobId/review` | 산출물 목록 · 미리보기 · 받기(승인된 연동 작업만) | B4 → 서명 주소 `GET` | 9분 동안 재사용, 서명 주소가 403이면 B4를 다시 받아 한 번 더 |
| `/jobs/:jobId/complete` | 포인트 · 최신 값 | A5 `include=points`, C2 | C2 2초 |
| `/jobs/:jobId/complete` | 위치 저장 | C6 | 동작할 때 |
| `/registry` | 등록부 목록 | F1 | 30초 동안 재사용 |
| `/registry/:profileId` | 프로파일 상세 · 판 | F2 (`version`) | 30초 동안 재사용 |
| `/registry` | 장치 자동 인식 | F3 | 동작할 때 |
| `/registry` | 프로파일로 연결(관리자 동작) | F4 | 동작할 때 |

### 로그인 · 공개 화면

| 경로 | 동작 | 호출 |
|---|---|---|
| `/login` | Google로 로그인 | 최상위 이동 `GET /api/oauth2/authorization/google` (계약 밖) |
| `/login` | 개발용 로그인(개발 서버만) | G1(쿠키 받기) → `POST /api/v1/auth/dev-login` (계약 밖) |
| `/privacy` | 개인정보처리방침 | 없음 |

## 관리자 동작

모두 `useRole()`(`shared/api/queries`)로 판단한다. 역할을 아직 모르면 버튼을 꺼 둔다.

| 화면 | 동작 | 멤버에게 보이는 것 | 서버 |
|---|---|---|---|
| 검토 · 승인 | 최종 승인(B3, `ApprovalBar`) | 꺼진 "승인하고 연결" 버튼과 "관리자만 최종 승인할 수 있습니다. 관리자에게 요청하세요." | 계약상 관리자 전용 |
| 진단 · 제어 | 승인 · 거절(E4, `PendingRow`) | 꺼진 "승인" · "거절" 버튼과 "관리자만 승인 · 거절할 수 있습니다. 관리자에게 요청하세요." | 계약상 관리자 전용 |
| 설비 등록부 | 프로파일로 연결(F4, `DiscoveryPanel`) | 꺼진 연결 버튼과 "관리자만 연결할 수 있습니다. 관리자에게 요청하세요." | 계약상 관리자 전용 |
| 처리 진행 | 실행 ID · 콘솔 링크 보기(`JobStages`) | 보이지 않음 | — |
