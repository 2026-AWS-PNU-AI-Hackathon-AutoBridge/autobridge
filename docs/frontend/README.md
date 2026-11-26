# frontend

AutoBridge 웹 화면이다. 사용자는 전력미터 매뉴얼(PDF · XLSX · CSV)이나 음성 요청을 올려 BMS 연동 작업을 맡기고(요청 → 처리 진행 → 검토 · 승인 → 위치 지정), 연동한 설비를 3D 건물 · 실시간 값 · 진단 · 제어 · 시험 측정 화면으로 운영한다. 화면은 정적 파일(SPA)로 배포되고, 같은 출처의 `/api`로 backend 공개 API만 부른다.

| 문서 | 내용 |
|---|---|
| [screens.md](screens.md) | 화면 · 라우트 목록, 권한, 화면별로 부르는 API와 조회 주기 |
| [architecture.md](architecture.md) | 폴더 층 · 기능 폴더 안 나누기, 상태를 두는 곳, API 클라이언트 · 계약 문자열 상수, 오류 처리, 조회 주기, 로그인 · 권한 |
| [api.md](api.md) | backend에 기대하는 것: 공개 API 목록, 쿠키 세션 · CSRF · 멱등 키, 계약 파일과 생성 타입 |
| [testing.md](testing.md) | 단위 · 컴포넌트 · 통합 · 계약 · e2e 시험과 시험 더블(MSW) |
| [accessibility.md](accessibility.md) | 접근성 기준(WCAG 2.1 AA), 앱이 지키는 약속, 접근성 시험 방법과 수동 점검 목록 |
| [conventions.md](conventions.md) | 코드 규칙(이름, 의존 방향, 데이터 · 상태, 스타일, 시험, 주석) |

관련 문서: [backend](../backend/README.md) · [ai](../ai/README.md) · [infra](../infra/README.md) · [계약](../contracts/README.md)

## 구성

| 항목 | 사용 |
|---|---|
| 언어 · 빌드 | TypeScript 5.9 · React 19 · Vite 8 (`build.target` = `es2022`) |
| 패키지 관리 | pnpm (`package.json`의 `packageManager`), Node는 [`.nvmrc`](../../frontend/.nvmrc) |
| 라우팅 | `react-router` (`BrowserRouter`, 화면 묶음은 `React.lazy`로 나눔) |
| 서버 데이터 | TanStack Query |
| API 호출 | `openapi-fetch` + 계약에서 만든 타입 [`src/types/schema.d.ts`](../../frontend/src/types/schema.d.ts) |
| 3D | `three` · `@react-three/fiber` · `@react-three/drei` (BMS 묶음 안에서 한 번 더 지연 로드) |
| 시험 | Vitest · Testing Library · MSW(시험 더블) · Ajv(계약 검사) · Playwright(e2e) |
| 검사 | ESLint(의존 방향 · React Hooks · 접근성) · Prettier |

```text
frontend/
├─ src/
│  ├─ main.tsx          진입점(공급자 → BrowserRouter → App)
│  ├─ app/              라우터 · 공급자 · 인증 가드 · 오류 경계 (기능을 조립만 한다)
│  │  ├─ shell/                            머리말 · 사이드바 · AI 대화 자리 · 화면 이동 알림 · 메뉴(nav.ts)
│  │  └─ home/                             홈의 연동 요청 카드
│  ├─ features/         기능 하나 = 폴더 하나, 서로 import하지 않는다
│  │  ├─ auth · privacy                    로그인 · 개인정보처리방침
│  │  ├─ request · progress · review       연동 요청 → 처리 진행 → 검토 · 승인
│  │  ├─ device-placement · registry       평면 위치 지정 · 설비 등록부
│  │  ├─ bms                               건물 운영(3D · 실시간 값 · 진단 · 제어 · 시험 측정 · Agent 기록)
│  │  └─ agent-chat                        AI 대화 창
│  ├─ shared/           기능을 모르는 공통 코드
│  │  ├─ api/                              클라이언트 · 오류 · 쓰기(write.ts) · 조회 훅(queries/) · 로그아웃
│  │  ├─ hooks/                            useIdempotencyKey · useStickyError
│  │  ├─ lib/                              계약 상태 상수(status.ts) · 작업 상태 · 주소 검사 · 로그인 복귀 …
│  │  └─ ui/                               Button · ErrorBox · DataTable · ScrollRegion · ConfirmDialog …
│  ├─ types/            schema.d.ts(생성) · api.ts(계약 타입 별칭)
│  ├─ styles/           tokens.css(디자인 토큰) · global.css
│  └─ assets/           해시 파일명으로 배포되는 이미지
├─ public/              그대로 복사되는 정적 파일(favicon.svg)
├─ tests/               setup.ts · render.tsx · bms/render.tsx(화면 시험 도구) · msw/(시험 더블) · contract/(계약 시험) · e2e/(Playwright)
├─ scripts/             generate-api.mjs(gen:api) · check-size.mjs(size)
└─ tsconfig.json        → tsconfig.app.json(src) · tsconfig.node.json(시험 · 설정 파일)
```

## 로컬 실행

Node([`.nvmrc`](../../frontend/.nvmrc))와 pnpm이 있어야 한다. pnpm은 `corepack enable`로 `packageManager` 버전을 쓴다.

```bash
cd frontend
corepack enable
pnpm install
pnpm dev          # 127.0.0.1:3000 (strictPort), /api → http://localhost:8080 프록시
```

- 화면은 실행 중에 시험 더블을 쓰지 않고 늘 실제 API를 부른다. 먼저 backend(:8080)와 그 뒤 구성 요소를 띄운다. 레포 루트의 [`scripts/dev.sh`](../../scripts/dev.sh)가 로컬 저장소 · ai-api · 가상 미터 · 게이트웨이 · backend를 한 번에 띄운다(자세한 내용은 [backend](../backend/README.md) · [infra](../infra/README.md)).
- 개발 서버(`import.meta.env.DEV`)에서는 로그인 화면에 "개발용 로그인 · 관리자 / 일반 멤버" 버튼이 생긴다. backend 로컬 프로필의 `POST /api/v1/auth/dev-login`을 부른다. 운영 빌드에는 이 코드가 들어가지 않는다.

## 명령

`package.json` 스크립트 이름 그대로다.

| 명령 | 하는 일 |
|---|---|
| `pnpm dev` | 개발 서버(`vite --host 127.0.0.1`, 포트 3000, `/api` 프록시) |
| `pnpm build` | `tsc -b && vite build` → `dist/` |
| `pnpm preview` | 빌드 결과 미리보기(`vite preview --host 127.0.0.1`) |
| `pnpm gen:api` | 계약 [`openapi.public.json`](../contracts/openapi.public.json) → `src/types/schema.d.ts`. 결과를 커밋한다 |
| `pnpm lint` | `eslint src tests scripts` + `prettier --check` |
| `pnpm format` | `prettier --write` |
| `pnpm typecheck` | `tsc -b` (앱 · 시험 설정을 나눠 검사) |
| `pnpm test` | 단위 · 컴포넌트 시험(Vitest, jsdom). `pnpm test --coverage`면 줄 커버리지 기준을 함께 본다 |
| `pnpm test:contract` | 계약 예시와 시험 더블 응답을 계약 스키마로 검사 |
| `pnpm e2e` | Playwright. 실제 로컬 스택이 떠 있어야 한다. AI(Bedrock) 단계는 `E2E_BEDROCK=1 pnpm e2e`, 접근성만 보려면 `pnpm exec playwright test tests/e2e/a11y*.spec.ts` |
| `pnpm size` | `dist/` 첫 화면 JS(gzip) 300 KiB 이하 검사. `pnpm build` 뒤에 돌린다 |

CI가 도는 순서는 `pnpm install --frozen-lockfile` → `pnpm gen:api`(+ `schema.d.ts` 차이 없음 확인) → `pnpm lint` → `pnpm typecheck` → `pnpm test --coverage` → `pnpm test:contract` → `pnpm build && pnpm size`다. e2e는 CI에서 돌리지 않는다. 레포 루트의 [`scripts/check.sh`](../../scripts/check.sh) `frontend`가 같은 검사를 로컬에서 한 번에 돌린다.

## 실제 모드와 시험 더블(MSW)

| | 실제 모드 | 시험 더블(MSW) |
|---|---|---|
| 쓰는 곳 | `pnpm dev` · `pnpm preview` · 운영 빌드 · `pnpm e2e` | `pnpm test` · `pnpm test:contract` (Node, `msw/node`) |
| API 상대 | backend(`VITE_API_BASE`, 기본 `/api`) | `tests/msw/handlers.ts`(입구)와 `tests/msw/handlers/*.ts`(리소스별)가 계약의 모든 공개 경로를 가로채 [`examples.json`](../contracts/examples.json) 예시에서 시작한 응답을 돌려준다 |
| 로그인 | Google OAuth 또는 개발용 로그인(개발 서버만) | 역할을 `?auth=admin\|member\|none`으로 바꾼다 |
| 응답 바꾸기 | 없음 | `?scenario=ok\|empty\|error\|slow` 또는 `X-Mock-Scenario` 헤더 |

브라우저용 MSW 워커는 없다. 제품 코드(`src/`)는 `tests/`를 import하지 않으므로 시험 더블이 빌드에 섞이지 않는다. 자세한 내용은 [testing.md](testing.md)에 있다.

## 환경 변수

`VITE_`로 시작하는 값은 빌드할 때 JS에 그대로 들어가므로 비밀을 넣지 않는다. `.env.development` · `.env.production`은 커밋하고, 로컬에서만 바꿀 값은 `.env.local`(`.gitignore`의 `.env*.local`)에 둔다. 예시는 [`.env.example`](../../frontend/.env.example)에 있다.

| 이름 | 쓰는 곳 | 기본값 | 뜻 |
|---|---|---|---|
| `VITE_API_BASE` | 화면 | `/api` | API 서버 주소(계약 `servers.url`). 뒤에 `/v1/…` 경로가 붙는다. 끝의 `/`는 떼고 쓴다 |
| `VITE_PRIVACY_CONTACT` | 화면(`/privacy`) | 없음 | 개인정보처리방침의 문의 이메일. Google OAuth 동의 화면의 지원 이메일과 같게 둔다. 비우면 동의 화면 안내 문장을 쓴다 |
| `CONTRACTS_DIR` | `gen:api` · Vite `@contracts` 별칭 · 계약 시험 | `../docs/contracts` | 계약 파일 폴더 |
| `E2E_BEDROCK` | `pnpm e2e` | 없음 | `1`이면 실제 AI(Bedrock)를 부르는 e2e 단계도 돈다 |
| `PLAYWRIGHT_CHANNEL` | `pnpm e2e` | 없음 | Playwright 브라우저 채널(예: 설치된 Chrome) |

`pnpm test`는 `VITE_API_BASE`를 `http://localhost/api`로 고정한다(`vitest.config.ts`).

## 빌드 산출물과 배포

`pnpm build` 결과는 정적 파일뿐이다.

| 파일 | 내용 | 캐시(CI 배포 기준) |
|---|---|---|
| `dist/index.html` | 진입 HTML | `no-cache` |
| `dist/assets/*` | 해시 파일명 JS · CSS · 이미지(지연 로드 묶음 포함) | `public,max-age=31536000,immutable` |
| `dist/favicon.svg` | `public/`에서 복사 | `public,max-age=300` |

- 크기 제한: `index.html`이 바로 불러오는 JS와 그 정적 import를 합쳐 gzip 300 KiB 이하(`pnpm size`). 3D와 화면 묶음은 지연 로드라 이 계산에 들어가지 않는다.
- 배포는 [`.github/workflows/frontend.yml`](../../.github/workflows/frontend.yml)이 `main` 푸시에서 한다. `dist/assets`를 먼저 올리되 지난 배포의 파일은 지우지 않고(열려 있던 화면의 지연 로드가 깨지지 않게), `index.html`을 `releases/<SHA>/`에 보관한 뒤 루트 `index.html`을 바꾸고 무효화한다. 스모크 시험이 실패하면 직전 `index.html`로 되돌린다. 수동 롤백도 다시 빌드하지 않고 전환만 한다.
- 배포 대상(정적 호스팅 · `/api` 경로 · 보안 헤더)에 기대하는 것은 [api.md](api.md#호스팅에-기대하는-것)에 있다.
