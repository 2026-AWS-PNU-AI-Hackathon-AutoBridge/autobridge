# 시험

| 종류 | 명령 | 위치 | 상대 | CI |
|---|---|---|---|---|
| 단위 · 컴포넌트 · 통합 | `pnpm test` | 대상 옆 `src/**/*.test.ts(x)` | MSW 시험 더블 | 돈다(`--coverage`) |
| 계약 | `pnpm test:contract` | `tests/contract/*.test.ts` | 계약 스키마 · 예시 · 시험 더블 | 돈다 |
| e2e | `pnpm e2e` | `tests/e2e/*.spec.ts` | 실제 로컬 스택 | 돌리지 않는다 |

제품 코드(`src/`)는 `tests/`를 import하지 않는다. 시험 쪽은 `@tests/*` 별칭(`vitest.config.ts`, `vitest.contract.config.ts`)으로 `tests/`를 읽는다.

접근성 시험(jsdom 시험 · axe · 키보드 e2e)은 [accessibility.md](accessibility.md#시험-방법)에 따로 정리했다.

## 단위 · 컴포넌트 · 통합 시험

- 설정: [`vitest.config.ts`](../../frontend/vitest.config.ts). 환경 `jsdom`, 준비 파일 [`tests/setup.ts`](../../frontend/tests/setup.ts), `VITE_API_BASE`는 `http://localhost/api`로 고정한다.
- `tests/setup.ts`가 MSW 서버(`msw/node`)를 켠다. 시험 더블이 없는 요청은 오류로 끝낸다(`onUnhandledRequest: 'error'`). 시험마다 핸들러와 시험 더블 저장소를 처음 상태로 되돌린다(`resetMock`). jsdom에 없는 `HTMLDialogElement`의 `showModal` · `close`도 여기서 채운다.
- 응답을 바꿀 때는 `server.use(...)`로 MSW 핸들러를 바꾼다. `fetch`를 직접 가짜로 만들지 않는다. 역할은 `setMockRole('member')`로 바꾼다.
- 화면을 그리는 공용 도구:

  | 파일 | 함수 | 쓰는 곳 |
  |---|---|---|
  | [`tests/render.tsx`](../../frontend/tests/render.tsx) | `renderRoutes(주소, 라우트 목록)` | 라우트 화면(연동 요청 · 처리 진행 · 검토 · 라우터). 시험마다 새 `QueryClient`(재시도 없음)와 `MemoryRouter`. 지금 주소는 `LocationProbe`(`data-testid="location"`)로 확인한다 |
  | [`tests/bms/render.tsx`](../../frontend/tests/bms/render.tsx) | `renderWithClient` · `renderHookWithClient` · `createTestClient` | BMS 컴포넌트 · 훅. `route`를 주면 그 경로 패턴(예: `/agent/:jobId`)으로 그린다 |

- 통합 시험: [`src/app/integrationFlow.test.tsx`](../../frontend/src/app/integrationFlow.test.tsx)가 연동 요청 → 처리 진행 → 검토 → 승인 → 위치 지정을 한 흐름으로 지나간다. BMS 대시보드는 `features/bms/components/BmsDashboard.test.tsx`가 현황 · 설비 상세 · 상태 줄 · 오류 재시도 · B3 승인 뒤 무효화 · 제어 승인 · 경보 확인 · Agent 기록 · 시험 측정 · 검사 기록 보기를 MSW로 본다.
- 커버리지: `src/**/*.{ts,tsx}` 전체(시험 · `src/types` · `main.tsx` · `vite-env.d.ts` 제외), 문턱은 줄 75% · 문장 73% · 함수 72% · 분기 65%(`vitest.config.ts`의 `coverage.thresholds`)이고 CI의 `pnpm test --coverage`가 검사한다. 시험을 더할 때마다 올린다.

## 시험 더블(MSW)

[`tests/msw/handlers.ts`](../../frontend/tests/msw/handlers.ts)가 입구다. 계약 `openapi.public.json`의 모든 경로(`*/api/v1/…`)에 핸들러를 만들고, 응답은 [`examples.json`](../contracts/examples.json)의 예시에서 시작한다. 작업 · 설비 · 제어 상태를 메모리 저장소에 두어 쓰기 뒤 조회가 이어지게 한다. 리소스별 처리는 `tests/msw/handlers/` 폴더에 있다.

| 파일 | 맡은 것 |
|---|---|
| `router.ts` | 계약 경로 → 공통 규칙(시나리오 → 로그인 → 401 → 503 → 관리자 전용 → 멱등 키 → 작업 404) → 리소스 처리 |
| `jobs.ts` | A1~A7 · C5 · E1 · E6 |
| `review.ts` | B1~B4 |
| `devices.ts` | C1~C4 · C6 · C7 · E7 |
| `ops.ts` | D1 · D2 · E2~E5 |
| `registry.ts` | F1~F4 |
| `files.ts` | 업로드 · 산출물 · 로그인 주소 |
| `store.ts` | 메모리 저장소, `resetMock` · `setRole` · `problem` · `fail` |
| `points.ts` · `examples.ts` · `context.ts` | 포인트 만들기 · 예시 꺼내기 · 처리 함수 모양 |

| 바꾸는 방법 | 값 | 효과 |
|---|---|---|
| `?scenario=` 또는 헤더 `X-Mock-Scenario` | `ok`(기본) | 예시 응답 |
| | `empty` | 목록이 빈 응답 |
| | `error` | 503 `UPSTREAM_AI_FAILED` Problem |
| | `slow` | 1.8초 늦게 응답 |
| `?auth=` | `admin` · `member` · `none` | G1 역할. `none`이면 G1 · G2를 뺀 모든 API가 401 `UNAUTHENTICATED` |
| `?jobStatus=` | 작업 상태 값 | A5 `status`를 그 값으로 |

검색어(`?scenario=` · `?auth=` · `?jobStatus=`)는 요청 주소가 아니라 지금 문서 주소(`location.search`)에서 읽는다.

계약 규칙도 흉내 낸다.

- `member`가 B3 · E4 · F4를 부르면 403 `FORBIDDEN`을 준다.
- 같은 `Idempotency-Key` + 같은 본문이면 처음 응답을 다시 주고, 본문이 다르면 409 `IDEMPOTENCY_CONFLICT`를 준다.
- 없는 작업의 A5 · A6 · B1~B4는 404 `NOT_FOUND`를 준다.
- A5는 `include=points`가 없으면 `points`를 빈 배열로 준다.

## 계약 시험

[`tests/contract/public.test.ts`](../../frontend/tests/contract/public.test.ts)가 Ajv로 [`openapi.public.json`](../contracts/openapi.public.json)을 읽어 검사한다(환경 `node`, 설정 `vitest.contract.config.ts`).

- 공개 operation 33개의 예시 응답이 각자 응답 스키마에 맞는다(빠진 operation이 없어야 통과한다).
- 시험 더블이 실제로 돌려주는 응답(성공 · `empty` · `error`)과 만든 포인트 · Problem이 스키마에 맞는다.
- 시험 더블의 멱등 처리 · 검토 순서 · B3 승인 · 산출물 흐름이 계약대로 움직인다.

계약이 바뀌면 `pnpm gen:api` → `pnpm typecheck` → `pnpm test:contract` 순서로 맞춘다.

## e2e(Playwright)

설정은 [`playwright.config.ts`](../../frontend/playwright.config.ts). 시험 더블 없이 실제 로컬 스택을 상대로 돈다.

```bash
# 레포 루트에서 저장소 · backend · ai-api · 가상 미터 · 게이트웨이와 데모 설비를 띄운다
scripts/dev.sh
# frontend/에서
pnpm e2e                    # AI(Bedrock)가 필요 없는 시험
E2E_BEDROCK=1 pnpm e2e      # AI 단계까지(AWS 자격 증명이 있는 셸)
```

| 설정 | 값 |
|---|---|
| `baseURL` | `http://localhost:3000`. 떠 있는 개발 서버를 쓰고, 없으면 `pnpm dev`를 띄운다 |
| 화면 크기 | 기본 1440×1000. 모바일 시험은 390×844로 바꾼다 |
| 병렬 | 하지 않는다(`workers: 1`). 가상 미터 · 작업 목록 같은 서버 상태를 함께 쓴다 |
| 시간 제한 | 시험 120초, `expect` 15초 |
| 실패 기록 | 스크린샷 · trace(실패할 때만) |
| 브라우저 채널 | `PLAYWRIGHT_CHANNEL` |
| 로그인 | `tests/e2e/support.ts`의 `test`가 시험마다 개발용 로그인(`loginAs`)을 한다. 기본은 관리자, `test.use({ role: 'member' })`로 멤버 |
| 정리 | 시작 전 · 끝난 뒤 이름이 `E2E`로 시작하는 설비를 지운다(`tests/e2e/cleanup.ts` → 레포 루트 `scripts/local_cleanup.py`, `uv` 필요) |

| 파일 | 다루는 것 |
|---|---|
| `auth.spec.ts` | 로그인 전 화면, 개발용 로그인(관리자 · 일반 멤버), 관리자 기능 막힘, 로그아웃 |
| `privacy.spec.ts` | 로그인 없이 여는 개인정보처리방침 |
| `shell.spec.ts` | 메뉴 · 홈 · AI 대화 창 배치, 설비 탐색 |
| `bms.spec.ts` | C2 최신 값, 설비 링크, C4 · C7 · E7 가상 미터 시연, 통신 끊김 · 빈 데이터, C5, E5 |
| `registry.spec.ts` | 등록부 판 보기, 장치 인식, 프로파일로 연결 |
| `request.spec.ts` | 매뉴얼 업로드, 요청 문장 확정 |
| `a11y.spec.ts` | axe-core 검사: 데스크톱 1440 · 모바일 390 × 관리자 · 멤버, 오류(모든 API 503) · 빈 목록 · 대화 상자 상태. 자세한 것은 [accessibility.md](accessibility.md#e2e-두-파일) |
| `a11y-keyboard.spec.ts` | 키보드만으로 로그인 · 폼, 문서 제목, 화면 이동 포커스 · 알림, 보이지 않는 Tab 정지점, 모달, 위험 동작 포커스, 멤버 버튼, 실시간 알림 반복 |
| `bedrock.spec.ts` | `E2E_BEDROCK=1`일 때만: A2 · A4, 연동 끝까지(B1 · B2 · B3 · C6 · B4), E6 진단, E3 · E4 제어, E1 대화, C5 → A5 고장 검출 |

`a11y-support.ts`(axe · Tab 순회 · 응답 바꿔치기)와 `support.ts`(로그인 · 데모 설비 · `json`)는 시험 파일이 아니라 공용 도구다.
