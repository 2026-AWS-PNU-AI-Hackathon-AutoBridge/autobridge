// 화면 틀(디자인 · 메뉴 · AI 사이드바 · 반응형) — 실제 서버 데이터로 그린 화면을 본다. AI 답은 bedrock.spec.ts.
import { DEMO, demoProfileId, expect, test, watch } from './support';

test('홈은 설비 탐색부터 보이고, 화면 설정(테마 · 배치) 메뉴는 없다', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: '설비 탐색' })).toBeVisible();
  await expect(page.getByRole('button', { name: '설정' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '로그아웃' })).toHaveCount(0);
  await page.getByRole('button', { name: '사용자 프로필' }).click();
  await expect(page.getByRole('button', { name: '로그아웃' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '로그아웃' })).toHaveCount(0);
});

test('설비 탐색: 서버 설비 목록(C1)을 검색 · 보기 전환하고 설비 상세로 간다', async ({ page }) => {
  await page.goto('/');
  const explorer = page.getByRole('region', { name: '설비 탐색', exact: true });
  await explorer.getByLabel('설비 검색').fill('존재하지않는설비');
  await expect(explorer.getByText('검색 조건에 맞는 설비가 없습니다.')).toBeVisible();
  await explorer.getByRole('button', { name: '필터 초기화' }).click();
  await explorer.getByLabel('설비 검색').fill(DEMO.name);
  await expect(explorer.getByRole('status')).toContainText('1대 표시');
  await explorer.getByRole('button', { name: '카드', exact: true }).click();
  await expect(explorer.locator('ul')).toHaveAttribute('data-view', 'grid');
  await explorer.getByRole('button', { name: new RegExp(DEMO.name) }).click();
  await expect(page).toHaveURL(/\/bms/);
});

test('사이드 메뉴가 연동 흐름과 BMS 화면을 잇는다', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: '주 메뉴' });
  await nav.getByRole('link', { name: 'BMS 현황' }).click();
  await expect(page).toHaveURL(/\/bms$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'BMS 현황', exact: true }),
  ).toBeVisible();
  await nav.getByRole('link', { name: '연동 요청' }).click();
  await expect(page).toHaveURL(/\/request$/);
  await expect(nav.getByRole('link', { name: '연동 요청' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await nav.getByRole('link', { name: '진단 · 제어' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: '진단 · 제어', exact: true }),
  ).toBeVisible();
});

test('AI 사이드바가 작업 공간 폭을 줄이고 닫으면 되돌리며, 모바일에서도 넘치지 않는다', async ({
  page,
}) => {
  await page.goto('/');
  const main = page.locator('#app-content');
  const before = (await main.boundingBox())!.width;
  const launcher = page.getByRole('button', { name: 'AI에게 묻기', exact: true });
  await launcher.click();
  const chat = page.getByRole('complementary', { name: 'AI 챗봇 대화' });
  await expect(chat).toBeVisible();
  await expect.poll(async () => (await main.boundingBox())!.width).toBe(before - 380);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'AI 대화 닫기' }).click();
  await expect(chat).toBeHidden();
  await expect.poll(async () => (await main.boundingBox())!.width).toBe(before);
  await launcher.click();
  await page.getByRole('textbox', { name: 'Agent 질문' }).press('Escape');
  await expect(launcher).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await launcher.click();
  await expect(chat).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(chat.getByRole('button', { name: 'AI 대화 닫기' })).toBeVisible();
});

test('BMS KPI 값이 카드 안에 맞고, AI 사이드바를 열어도 넘치지 않는다', async ({ page }) => {
  await page.goto('/bms');
  await expect(page.getByText('누적 전력량', { exact: true }).first()).toBeVisible();
  const values = page.locator('dl dd').filter({ hasText: /kWh|kW/ });
  for (const value of await values.all())
    expect(await value.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'AI에게 묻기', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'AI 챗봇 대화' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  for (const value of await values.all())
    expect(await value.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('등록부는 목록 · 상세 우선, 진단 · 제어는 승인 대기부터, 시험 측정은 점검 설정이 그래프보다 먼저', async ({
  page,
}) => {
  await page.goto('/registry');
  await expect(page.getByRole('heading', { name: '프로파일 목록' })).toBeVisible();
  await expect(page.getByRole('button', { name: '장치 자동 인식', exact: true })).not.toBeVisible();
  await page
    .getByRole('link', { name: /GIMAC1000/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: /GIMAC1000 · 버전 기록/ })).toBeVisible();
  await page.goto('/control');
  await expect(page.getByRole('heading', { name: '제어 제안 승인' })).toBeVisible();
  await page.getByRole('button', { name: '설비 진단', exact: true }).click();
  await expect(page.getByRole('heading', { name: '진단·제안' })).toBeVisible();
  await page.getByRole('button', { name: '감사 기록', exact: true }).click();
  await expect(page.locator('#bms-audit')).toBeVisible();

  await page.goto('/tests');
  const start = page.getByRole('button', { name: '점검 시작', exact: true });
  await expect(start).toBeVisible();
  await page.getByRole('button', { name: '전력미터 전체', exact: true }).click();
  await expect(start).toBeEnabled();
  const charts = page.getByRole('heading', { name: '측정 추이 · 분석', exact: true });
  expect((await start.boundingBox())!.y).toBeLessThan((await charts.boundingBox())!.y);
  // 예시 그래프 스위치는 없다 — 그래프는 서버 값(D1 · C3 · C7)만 그린다
  await expect(page.getByRole('checkbox', { name: '예시로 미리보기' })).toHaveCount(0);
  await expect(page.getByText('예시 데이터')).toHaveCount(0);
  // ⑦ 실시간 그래프는 데모 가상 미터의 C2 값으로 그린다
  await expect(
    page.getByRole('heading', { name: '가상 현장 실시간 1초', exact: true }),
  ).toBeVisible();
});

test('없는 작업의 Agent 기록 주소는 다른 기록을 보여 주지 않는다', async ({ page }) => {
  await page.goto('/agent/unknown-audit');
  await expect(page.getByText(/단계 기록을 불러오지 못했습니다/)).toBeVisible();
  await expect(page.locator('button[aria-expanded="true"]')).toHaveCount(0);
});

test('모든 화면이 데스크톱 · 모바일에서 가로로 넘치지 않고 오류 없이 뜬다', async ({ page }) => {
  test.setTimeout(180_000);
  const bad = watch(page);
  for (const route of [
    '/',
    '/bms',
    '/control',
    '/tests',
    '/agent',
    '/records',
    '/request',
    '/jobs',
    '/review',
    '/registry',
    // 데모 설비가 쓰는 프로파일 — 실제 매뉴얼 연동으로 만든 prof_job_… (scripts/local_demo.py)
    `/registry/${await demoProfileId(page)}`,
    '/unknown-audit-route',
  ]) {
    await page.goto(route);
    await expect(page.locator('h1'), route).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), {
        message: route,
      })
      .toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ['/', '/bms', '/request', '/jobs']) {
    await page.goto(route);
    await expect(page.locator('h1'), route).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), {
        message: route,
      })
      .toBe(true);
  }
  expect(bad, '예상하지 못한 콘솔 오류 · 실패한 요청').toEqual([]);
});
