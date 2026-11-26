import { defineConfig } from '@playwright/test';
// 끝까지 시험(e2e). 시험 더블 없이 실제 로컬 스택을 상대로 돈다.
//   1) 저장소 · backend · ai-api · 가상 미터 · 게이트웨이: scripts/dev.sh (또는 docker compose --profile app up -d)
//   2) pnpm e2e — 화면(:3000, /api → :8080)은 떠 있으면 그대로 쓰고, 없으면 pnpm dev로 띄운다
//   AI(Bedrock)가 있어야 하는 단계는 E2E_BEDROCK=1 pnpm e2e 일 때만 돈다(tests/e2e/support.ts needBedrock).
export default defineConfig({
  testDir: 'tests/e2e',
  // 시험이 만든 설비(이름 앞말 E2E)를 시작 전 · 끝난 뒤 지운다 (scripts/local_cleanup.py)
  globalSetup: './tests/e2e/cleanup.ts',
  globalTeardown: './tests/e2e/cleanup.ts',
  // 서버 상태(가상 미터 · 작업 목록)를 함께 쓰므로 한 번에 하나씩
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    channel: process.env.PLAYWRIGHT_CHANNEL,
    baseURL: 'http://localhost:3000',
    headless: true,
    viewport: { width: 1440, height: 1000 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:3000',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
