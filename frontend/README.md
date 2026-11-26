# frontend

AutoBridge 웹 화면(React · TypeScript · Vite SPA)이다. 전력미터 매뉴얼을 올려 BMS 연동 작업을 맡기고(요청 → 처리 진행 → 검토 · 승인 → 위치 지정), 연동한 설비를 3D 건물 · 실시간 값 · 진단 · 제어 · 시험 측정 화면으로 운영한다. 같은 출처의 `/api`로 backend 공개 API를 부른다.

문서: [`docs/frontend/`](../docs/frontend/README.md) — 화면 · 라우트, 설계, 의존하는 API, 시험, 코드 규칙, [접근성](../docs/frontend/accessibility.md)(WCAG 2.1 AA).

## 준비물

- Node([`.nvmrc`](.nvmrc))
- pnpm(`corepack enable`, 버전은 `package.json`의 `packageManager`)
- 로컬 실행 · e2e에는 backend가 `http://localhost:8080`에 떠 있어야 한다(레포 루트 `scripts/dev.sh`)

## 실행

```bash
corepack enable
pnpm install
pnpm dev            # 127.0.0.1:3000, /api → http://localhost:8080 프록시
```

## 시험 · 검사

```bash
pnpm lint           # eslint + prettier --check
pnpm typecheck      # tsc -b
pnpm test           # 단위 · 컴포넌트 · 통합(Vitest + MSW, jsdom)
pnpm test:contract  # 계약 스키마 검사
pnpm build && pnpm size   # 운영 빌드 · 첫 화면 JS gzip 300 KiB 이하
pnpm e2e            # Playwright, 실제 로컬 스택 필요 (AI 단계는 E2E_BEDROCK=1)
pnpm exec playwright test tests/e2e/a11y*.spec.ts   # 접근성(axe · 키보드)만
pnpm gen:api        # 계약 → src/types/schema.d.ts (결과를 커밋)
```
