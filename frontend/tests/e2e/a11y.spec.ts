// 접근성(WCAG 2.1 AA) — axe-core로 실제 모드 화면 전체를 검사한다.
// 데스크톱(1440) · 모바일(390) × 관리자 · 멤버, 그리고 오류 · 빈 상태 · 대화 상자 상태를 본다.
// AI(Bedrock) 없이 돈다. 작업 · 프로파일이 있어야 하는 화면은 지금 서버에 있는 것을 쓰고, 없으면 건너뛴다.
// 키보드 · 포커스 · 문서 제목은 a11y-keyboard.spec.ts가 본다.
import { audit, axe, emptyLists, failAllApi } from './a11y-support';
import { API, expect, json, test, type Role } from './support';

type Job = { jobId: string; type: string; status: string };

const SCREENS: [string, string, string | RegExp][] = [
  ['홈', '/', /운영|대시보드|AutoBridge/],
  ['BMS', '/bms', /BMS|건물/],
  ['진단 · 제어', '/control', /진단|제어/],
  ['시험 측정', '/tests', /시험/],
  ['검사 기록', '/records', /검사/],
  ['Agent', '/agent', /Agent|수리/],
  ['연동 요청', '/request', /연동 요청/],
  ['처리 진행', '/jobs', /처리|진행|작업/],
  ['검토', '/review', /검토/],
  ['등록부', '/registry', /등록부/],
  ['없는 주소', '/없는-주소', /찾을 수 없습니다/],
];

const VIEWPORTS = [
  ['데스크톱', { width: 1440, height: 1000 }],
  ['모바일 390', { width: 390, height: 844 }],
] as const;

test.describe('로그인 전', () => {
  for (const [label, viewport] of VIEWPORTS) {
    test(`로그인 · 개인정보처리방침 (${label})`, async ({ browser }) => {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await audit(page, '/login', '매뉴얼에서 연결까지.');
      expect(await page.evaluate(() => document.documentElement.lang)).toBe('ko');
      await audit(page, '/privacy', '개인정보처리방침');
      // 세션 만료로 돌아온 경우의 안내도 검사한다
      await audit(page, '/login?next=%2Fjobs', '매뉴얼에서 연결까지.');
      await context.close();
    });
  }
});

for (const role of ['admin', 'member'] as Role[]) {
  for (const [label, viewport] of VIEWPORTS) {
    test.describe(`${role === 'admin' ? '관리자' : '멤버'} · ${label}`, () => {
      test.use({ role, viewport });
      for (const [name, path, ready] of SCREENS) {
        test(`${name} 화면`, async ({ page }) => {
          await audit(page, path, ready);
        });
      }
    });
  }
}

test('작업 하나 · 검토 · 완료 · 수리 기록 · 프로파일 상세', async ({ page }) => {
  const jobs = await json<{ items: Job[] }>(page.request, `${API}/jobs?limit=50`);
  const approved = jobs.items.find((j) => j.type === 'integration' && j.status === 'approved');
  const failed = jobs.items.find((j) => j.type === 'integration' && j.status === 'failed');
  const any = jobs.items.find((j) => j.type === 'integration') ?? jobs.items[0];
  const repair = jobs.items.find((j) => j.type === 'fault_test');
  const registry = await json<{ items: { profileId: string }[] }>(page.request, `${API}/registry`);
  test.skip(!any && !registry.items.length, '서버에 작업 · 프로파일이 없음');
  if (any) await audit(page, `/jobs/${any.jobId}`, /처리|진행|작업/);
  if (approved) {
    await audit(page, `/jobs/${approved.jobId}/review`, /검토/);
    await audit(page, `/jobs/${approved.jobId}/complete`, /완료|위치|평면/);
  }
  if (failed) await audit(page, `/jobs/${failed.jobId}/review`, /검토/);
  if (repair) await audit(page, `/agent/${repair.jobId}`, /Agent|수리/);
  if (registry.items[0]) {
    await audit(page, `/registry/${registry.items[0].profileId}`, /등록부|프로파일/);
  }
});

test.describe('오류 상태(모든 API 503)', () => {
  for (const [label, viewport] of VIEWPORTS) {
    test.describe(label, () => {
      test.use({ viewport });
      for (const [name, path, ready] of SCREENS.slice(0, 10)) {
        test(`${name} 화면`, async ({ page }) => {
          await failAllApi(page);
          await audit(page, path, ready);
          // 오류 상자(다시 시도 · 요청 ID)가 보이는 화면이면 경고 문장이 있어야 한다
          await expect(page.locator('#app-content')).toBeVisible();
        });
      }
    });
  }
});

test.describe('빈 상태(목록이 비었음)', () => {
  for (const [name, path, ready] of SCREENS.slice(0, 10)) {
    test(`${name} 화면`, async ({ page }) => {
      await emptyLists(page);
      await audit(page, path, ready);
    });
  }
});

test.describe('대화 상자 · 메뉴 상태', () => {
  test('3D 크게 보기 대화 상자', async ({ page }) => {
    await page.goto('/bms');
    const open = page.getByRole('button', { name: /크게 보기/ }).first();
    await expect(open).toBeVisible({ timeout: 30_000 });
    await open.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await axe(page, '3D 크게 보기');
  });

  test('AI 대화창(데스크톱 · 모바일)', async ({ page }) => {
    for (const viewport of [VIEWPORTS[0][1], VIEWPORTS[1][1]]) {
      await page.setViewportSize(viewport);
      await page.goto('/');
      await page.getByRole('button', { name: 'AI에게 묻기' }).first().click();
      await expect(page.locator('#agent-chat-panel')).toBeVisible();
      await axe(page, `AI 대화창 ${viewport.width}`);
    }
  });

  test('모바일 메뉴 열림', async ({ page }) => {
    await page.setViewportSize(VIEWPORTS[1][1]);
    await page.goto('/');
    await page.getByRole('button', { name: '메뉴 열기' }).click();
    await expect(page.locator('#app-sidebar')).not.toHaveAttribute('inert', /.*/);
    await axe(page, '모바일 메뉴');
  });
});
