# 코드 규칙

ESLint · Prettier가 잡는 것은 적지 않고, 사람이 지켜야 하는 것만 적는다. 규칙을 바꾸면 이 문서와 `frontend/eslint.config.js`를 같은 변경에서 고친다.

## 서식

- Prettier([`.prettierrc.json`](../../frontend/.prettierrc.json))가 정한다. `pnpm lint`가 `prettier --check`까지 본다.
- import는 외부 패키지 → `@/` 별칭 → 상대 경로 순서로 쓰고, 묶음 사이에 빈 줄을 하나 둔다.
- 다른 기능 · 층의 파일은 `@/`로, 같은 폴더 안은 `./`로 가져온다.

## 이름

| 대상 | 규칙 | 예 |
|---|---|---|
| 폴더 | 소문자 kebab-case | `features/device-placement/` |
| 컴포넌트 파일 · 컴포넌트 | PascalCase, 파일 하나에 내보내는 컴포넌트 하나 | `ReviewTable.tsx` |
| 화면 컴포넌트 | `<이름>Page` | `ReviewPage.tsx` |
| 훅 | `use` + camelCase | `useJob.ts` |
| 그 밖의 `.ts` | camelCase | `artifactPreview.ts` |
| 상수 | UPPER_SNAKE_CASE | `POLL_MS` |
| 시험 | 대상 옆 `<대상>.test.ts(x)` | `ReviewTable.test.tsx` |

`features/bms` 안의 일부 `.ts`는 kebab-case(`building-config.ts` · `floor-layouts.ts` · `audit/audit-store.ts` 등)로 남아 있다. 새 파일은 위 규칙을 따른다.

계약에서 온 타입은 OpenAPI 스키마 이름을 그대로 쓴다(`Job` · `Problem`). `src/types/api.ts`에서 별칭으로 내보낸다. 계약이 `string`으로만 정한 상태 · 종류 값은 `src/shared/lib/status.ts`의 상수와 타입(`JobStatus` · `ControlStatus` …)을 쓰고, 화면 코드에 문자열을 흩어 쓰지 않는다.

## 폴더와 의존 방향

```text
src/
├─ app/        라우터 · 공급자 · 가드 · 오류 경계 · AppLayout · shell/ — 기능을 조립만 한다
├─ features/   기능 하나 = 폴더 하나 (화면 · 컴포넌트 · 이 기능만 쓰는 훅)
├─ shared/     기능을 모르는 공통 코드 (api · hooks · lib · ui)
└─ types/      계약 타입
```

- 의존 방향은 `app → features → shared → types` 한쪽이다. 거꾸로 가져오지 않는다.
- 기능끼리 import하지 않는다. 두 기능이 같은 것을 쓰게 되면 `shared`로 옮긴다.
- `shared`는 기능 · 화면을 모른다. 계약 타입은 알아도 된다.
  - 두 기능 이상이 쓰는 조회 · 쓰기 훅은 `shared/api/queries/`에 둔다: `useMe` · `useRole` · `useJob` · `useJobs` · `useDevices` · `useCreateJob`, 조회 옵션 `devicesQuery` · `readingQuery`.
  - 화면을 모르는 공통 훅은 `shared/hooks/`에 둔다: `useIdempotencyKey` · `useStickyError`.
- 한 기능만 쓰는 코드는 그 기능 폴더에 둔다. 파일이 많아지면 맡은 일로 나눈다: `api/`(호출 · 조회 훅), `hooks/`(화면 상태 훅), `components/`(화면 조각), `lib/`(React 없는 계산). 처음부터 빈 폴더를 만들지 않는다. 지금 나눈 모습은 [architecture.md](architecture.md#기능-폴더-안-나누기)에 있다.
- 화면 컴포넌트(`<이름>Page`)는 데이터 훅을 부르고 조각을 배치만 한다.
- 기능 폴더 밖에서는 그 기능의 `index.ts`가 내보낸 것(주로 `<이름>Page`)만 쓴다.
- 층을 더 나누지 않는다(FSD의 entities · widgets 같은 층을 쓰지 않는다).
- `eslint.config.js`의 `import/no-restricted-paths`가 위 방향과 기능 사이 import를 검사한다. 기능 목록은 `src/features` 폴더에서 읽는다.

## 데이터 · 상태

- API는 `shared/api/client.ts`의 `client`를 `request()`로 감싸 부른다. 경로는 생성 타입 그대로(`/v1/…`) 쓰고, `as never` 같은 단언으로 타입 검사를 끄지 않는다.
- 서버 데이터는 TanStack Query로 다룬다(`useQuery` · `useApiMutation`). 주기 조회는 `refetchInterval`로 하고 `setInterval`로 API를 부르지 않는다. 클라이언트를 거치지 않는 곳은 서명 주소(S3) 업로드 · 받기와 개발용 로그인뿐이다.
- 응답은 계약 모양 그대로 캐시에 두고, 화면 모델이 필요하면 쓰는 쪽에서 `select`로 바꾼다(BMS는 `features/bms/model/`의 변환 함수).
- queryKey는 `shared/api/client.ts`의 `queryKeys`에서만 만든다. 한 기능의 쓰기가 다른 기능의 조회를 다시 부르게 할 때(예: A4 → A7) 같은 키를 써야 하기 때문이다.
- 쓰기 요청은 `writeHeaders()`로 CSRF 헤더를 넣고, 계약이 `Idempotency-Key`를 정한 요청은 `useIdempotencyKey()`로 동작마다 키 하나를 쓴다. 키 · CSRF · `Retry-After` 재시도를 한 번에 하려면 `shared/api/write.ts`의 `writeRequest`를 쓴다.
- 오류는 `ApiError`로 던지고, 화면에는 `message`(사용자 문장)만 보인다. 원인은 `detail`에 두고 화면 문구에 API ID · 경로 · 설정 이름을 쓰지 않는다.
- 상태를 두는 곳은 [architecture.md](architecture.md#상태를-두는-곳)를 따른다(서버 데이터 = Query, 공유할 선택 = URL, 나머지 = 컴포넌트 상태).

## 화면 · 스타일

- 색 · 글꼴 · 간격은 토큰(`styles/tokens.css`, 셸 안은 `--bms-*`)만 쓴다. 값을 직접 쓰지 않는다.
- `shared/ui`에 있는 컴포넌트를 다시 만들지 않는다. 모양이 조금 다르면 속성을 추가한다.
- 접근성 약속은 [accessibility.md](accessibility.md)를 따른다. 자주 놓치는 것:
  - 상태는 색 · 모양 · 글자를 같이 쓴다. 아이콘 버튼에는 `aria-label`을 붙인다.
  - 표는 `DataTable`(`label` 필수)로, 넘칠 수 있는 직접 만든 표는 `ScrollRegion`으로 감싼다.
  - 관리자 전용 쓰기 버튼은 `useRole()`로 멤버에게 끄고, 이유 문장을 `aria-describedby`로 잇는다.
  - 1초마다 바뀌는 값을 `role="status"` · `aria-live` 영역에 넣지 않는다. 자동으로 다시 묻는 조회의 오류는 `useStickyError`로 한 번만 알린다.
  - 위험한 쓰기는 `ConfirmDialog`나 확인 단계를 거치고, 실패하면 오류 문장으로 포커스를 옮긴다.

## 시험

- 단위 · 컴포넌트 시험은 대상 파일 옆에 둔다. 계약 시험 · e2e · 공통 설정만 `tests/`에 둔다.
- 단위 · 컴포넌트 시험은 `tests/msw`의 MSW 핸들러(시험 더블)로 응답을 바꾸고, `fetch`를 직접 가짜로 만들지 않는다. 제품 코드(`src/`)는 `tests/`를 import하지 않는다.
- 화면을 그릴 때는 공용 도구를 쓴다: 라우트 화면은 `tests/render.tsx`의 `renderRoutes`, BMS 컴포넌트 · 훅은 `tests/bms/render.tsx`의 `renderWithClient` · `renderHookWithClient`.
- 요소는 역할과 이름으로 찾는다(`getByRole` · `getByLabelText`). 낭독기 사용자가 듣는 이름이 곧 시험이 찾는 이름이다.
- 자세한 내용은 [testing.md](testing.md)에 있다.

## 주석

- 코드만 봐서는 알 수 없는 "왜"만 짧게 쓴다. 계약 API ID(C1 · A5 등)는 계약 용어라 써도 된다.
- 작업 번호 · 담당자 · 날짜 · 바뀐 이력은 커밋 메시지에 남기고 주석에 쓰지 않는다.
