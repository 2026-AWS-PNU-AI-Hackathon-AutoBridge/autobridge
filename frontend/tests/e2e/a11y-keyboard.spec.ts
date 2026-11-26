// 접근성 — 키보드 · 포커스 · 문서 제목 · 실시간 알림. 실제 로컬 스택을 상대로 돈다(Bedrock 없이).
// 보이지 않는 정지점(캔버스 안 · 닫힌 메뉴 · 화면 밖)과 포커스가 body로 빠지는 것을 실패로 본다.
import {
  focused,
  invisibleStops,
  onePendingControl,
  problem,
  tabTo,
  failAllApi,
} from './a11y-support';
import { API, DEMO, expect, json, test } from './support';

type Job = { jobId: string; type: string; status: string };

const MOBILE = { width: 390, height: 844 };

const TITLES: [string, string][] = [
  ['/', '운영 대시보드'],
  ['/bms', 'BMS 현황'],
  ['/control', '진단 · 제어'],
  ['/tests', '시험 측정'],
  ['/records', '검사 기록'],
  ['/agent', 'Agent 기록'],
  ['/request', '연동 요청'],
  ['/jobs', '처리 진행'],
  ['/review', '검토 · 승인'],
  ['/registry', '설비 등록부'],
  ['/없는-주소', '페이지를 찾을 수 없음'],
];

test.describe('키보드만으로', () => {
  test('로그인', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto('/login');
    const dev = page.getByRole('button', { name: '개발용 로그인 · 관리자' });
    await expect(dev).toBeVisible({ timeout: 30_000 });
    await tabTo(page, dev);
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('heading', { level: 1, name: '운영 대시보드', exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await context.close();
  });

  test('연동 요청 폼을 지나가고, 빠진 필수 칸으로 포커스가 간다', async ({ page }) => {
    await page.goto('/request');
    await expect(page.getByRole('heading', { name: /연동 요청/ }).first()).toBeVisible();
    const name = page.getByLabel('설비 이름 *', { exact: true });
    await tabTo(page, name);
    await page.keyboard.type('키보드 시험');
    await expect(name).toHaveValue('키보드 시험');
    await tabTo(page, page.getByLabel('매뉴얼 파일 선택'));
    await tabTo(page, page.getByLabel('원하는 연동 요청 *', { exact: true }));
    // 빈 칸이 남은 채 "연동 시작" → 첫 빈 칸에 aria-invalid와 포커스
    // 준비 전 버튼은 aria-disabled(누를 수는 있음)라 키보드로 누른다
    await page.getByRole('button', { name: '연동 시작' }).focus();
    await page.keyboard.press('Enter');
    const invalid = page.locator('[aria-invalid="true"]').first();
    await expect(invalid).toBeFocused();
    expect(await invalid.getAttribute('aria-describedby')).toBeTruthy();
  });
});

test.describe('문서 제목', () => {
  test('로그인 전 화면', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto('/login');
    await expect(page).toHaveTitle('로그인 · AutoBridge');
    await page.goto('/privacy');
    await expect(page).toHaveTitle('개인정보처리방침 · AutoBridge');
    await context.close();
  });

  test('로그인 뒤 화면마다 다른 제목', async ({ page }) => {
    for (const [path, name] of TITLES) {
      await page.goto(path);
      await expect(page, path).toHaveTitle(`${name} · AutoBridge`);
    }
  });
});

test.describe('화면 이동 뒤 포커스 · 알림', () => {
  test('메뉴 링크를 Enter로 누르면 새 화면 제목으로 포커스가 가고 알린다', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: '운영 대시보드' })).toBeVisible();
    const link = page.getByRole('navigation').getByRole('link', { name: /처리 진행/ });
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/jobs$/);
    const h1 = page.getByRole('heading', { level: 1 }).first();
    await expect(h1).toBeFocused();
    await expect(page.locator('#route-announcer')).toHaveText(/처리 진행 화면/);
    await expect(page).toHaveTitle('처리 진행 · AutoBridge');
  });

  test('BMS 묶음 안에서 보기만 바뀌어도 제목 · 포커스가 따라간다', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: '운영 대시보드' })).toBeVisible();
    await page
      .getByRole('navigation')
      .getByRole('link', { name: /검사 기록/ })
      .click();
    await expect(page).toHaveTitle('검사 기록 · AutoBridge');
    await expect(page.locator('#route-announcer')).toHaveText(/검사 기록 화면/);
    expect(await focused(page)).not.toBe('body');
  });
});

test.describe('Tab 순서에 보이지 않는 정지점이 없다', () => {
  for (const path of ['/', '/bms', '/control', '/tests', '/records', '/request', '/registry']) {
    test(`데스크톱 ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({
        timeout: 30_000,
      });
      await page.waitForLoadState('networkidle').catch(() => undefined);
      expect(await invisibleStops(page)).toEqual([]);
    });
  }

  for (const path of ['/', '/bms', '/jobs', '/request']) {
    test(`모바일 390 ${path} — 닫힌 메뉴는 Tab에서 빠진다`, async ({ page }) => {
      await page.setViewportSize(MOBILE);
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.locator('#app-sidebar')).toHaveAttribute('inert', /.*/);
      expect(await invisibleStops(page, 60)).toEqual([]);
    });
  }

  test('3D 크게 보기 대화 상자 안', async ({ page }) => {
    await page.goto('/bms');
    const open = page.getByRole('button', { name: '크게 보기' }).first();
    test.skip(
      !(await open.isVisible({ timeout: 30_000 }).catch(() => false)),
      'WebGL이 없어 3D가 꺼짐',
    );
    await open.click();
    const dialog = page.getByRole('dialog', { name: '3D 건물 크게 보기' });
    await expect(dialog).toBeVisible();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      // 모달 밖 페이지 요소로는 가지 않는다(맨 끝에서 브라우저 주소창으로 나가는 것은 괜찮다 = body)
      const inside = await dialog.evaluate(
        (d) => d.contains(document.activeElement) || document.activeElement === document.body,
      );
      expect(inside, `모달 밖으로 포커스가 나감: ${await focused(page)}`).toBe(true);
    }
    expect(await invisibleStops(page, 12)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
  });
});

test.describe('모바일 메뉴 · 대화창', () => {
  test.use({ viewport: MOBILE });

  test('메뉴를 열면 첫 링크로, Esc로 닫으면 메뉴 버튼으로 포커스가 간다', async ({ page }) => {
    await page.goto('/');
    const button = page.getByRole('button', { name: '메뉴 열기' });
    await button.click();
    await expect(page.locator('#app-sidebar')).not.toHaveAttribute('inert', /.*/);
    await expect(page.locator('#app-sidebar a').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#app-sidebar')).toHaveAttribute('inert', /.*/);
    await expect(button).toBeFocused();
  });

  test('대화창은 모달이다 — Tab이 뒤쪽 페이지로 빠지지 않고, Esc 뒤 여는 버튼으로 돌아온다', async ({
    page,
  }) => {
    await page.goto('/');
    const open = page.getByRole('button', { name: 'AI에게 묻기' }).first();
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'AI 대화' });
    await expect(dialog).toBeVisible();
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Tab');
      // 모달 밖 페이지 요소로는 가지 않는다(맨 끝에서 브라우저 주소창으로 나가는 것은 괜찮다 = body)
      const inside = await dialog.evaluate(
        (d) => d.contains(document.activeElement) || document.activeElement === document.body,
      );
      expect(inside, `대화창 밖으로 포커스가 나감: ${await focused(page)}`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
  });
});

test('프로필 메뉴를 Esc로 닫으면 프로필 버튼으로 돌아온다', async ({ page }) => {
  await page.goto('/');
  const profile = page.getByRole('button', { name: '사용자 프로필' });
  await profile.click();
  await page.keyboard.press('Escape');
  await expect(profile).toBeFocused();
});

test.describe('제어 제안 승인(위험한 동작)의 포커스', () => {
  test('승인 → 확인 문구, 돌아가기 → 승인 버튼, 확정 실패 → 오류 문장', async ({ page }) => {
    await onePendingControl(page, DEMO.id, DEMO.name);
    await page.route(/\/api\/v1\/control-requests\/[^/]+\/decision$/, (route) =>
      problem(route, 409, '이미 처리된 제안입니다', '시험용 409'),
    );
    await page.goto('/control');
    const approve = page.getByRole('button', { name: '승인', exact: true }).first();
    await expect(approve).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/영향: 최대 수요전력 기록만 0/).first()).toBeVisible();
    await approve.click();
    await expect(page.locator(':focus')).toHaveText(/명령을 실행합니다\(위험 높음\)/);
    await page.getByRole('button', { name: '돌아가기' }).click();
    await expect(approve).toBeFocused();
    await approve.click();
    await page.getByRole('button', { name: '승인 확정' }).click();
    await expect(page.locator(':focus')).toHaveAttribute('role', 'alert');
  });
});

test.describe('멤버', () => {
  test.use({ role: 'member' });

  test('제어 승인 · 거절은 꺼져 있고 이유를 보인다', async ({ page }) => {
    await onePendingControl(page, DEMO.id, DEMO.name);
    await page.goto('/control');
    const approve = page.getByRole('button', { name: '승인', exact: true }).first();
    await expect(approve).toBeDisabled({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: '거절', exact: true }).first()).toBeDisabled();
    await expect(
      page.getByText('관리자만 승인 · 거절할 수 있습니다. 관리자에게 요청하세요.').first(),
    ).toBeVisible();
  });

  test('등록부 연결(F4)은 꺼져 있고 이유를 보인다', async ({ page }) => {
    // 장치 자동 인식 결과는 시험용으로 바꿔 둔다(게이트웨이 · 가상 미터와 무관하게)
    await page.route(/\/api\/v1\/devices\/identify$/, (route) =>
      route.fulfill({
        json: {
          vendor: 'Demo',
          model: 'PM-E2E',
          method: 'modbus',
          candidates: [{ profileId: 'prof_e2e', version: 1, score: 0.9 }],
        },
      }),
    );
    await page.goto('/registry');
    await page.getByText('새 장치 자동 인식').click();
    await page.getByLabel('IP / 호스트').fill('127.0.0.1');
    await page.getByLabel('설비 이름').fill('E2E 멤버 시험');
    await page.getByRole('button', { name: '장치 자동 인식' }).click();
    await expect(
      page.getByText('관리자만 연결할 수 있습니다. 관리자에게 요청하세요.').first(),
    ).toBeVisible({ timeout: 30_000 });
  });

  test('검토 · 승인은 꺼져 있고 이유를 보인다', async ({ page }) => {
    const jobs = await json<{ items: Job[] }>(page.request, `${API}/jobs?limit=50`);
    const job = jobs.items.find((j) => j.type === 'integration' && j.status === 'approved');
    test.skip(!job, '서버에 승인된 연동 작업이 없음');
    // 검토 중인 작업처럼 보이게 바꿔 승인 막대를 연다(서버 상태는 바꾸지 않는다)
    await page.route(new RegExp(`/api/v1/jobs/${job!.jobId}(\\?.*)?$`), async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      await route.fulfill({ response: res, json: { ...body, status: 'review' } });
    });
    await page.goto(`/jobs/${job!.jobId}/review`);
    await expect(page.getByText(/관리자만 최종 승인할 수 있습니다/).first()).toBeVisible({
      timeout: 30_000,
    });
  });
});

test('검토 · 승인 확정이 실패하면 오류 상자로 포커스가 간다', async ({ page }) => {
  const jobs = await json<{ items: Job[] }>(page.request, `${API}/jobs?limit=50`);
  const job = jobs.items.find((j) => j.type === 'integration' && j.status === 'approved');
  test.skip(!job, '서버에 승인된 연동 작업이 없음');
  await page.route(new RegExp(`/api/v1/jobs/${job!.jobId}(\\?.*)?$`), async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    const points = ((body.points as { review?: unknown }[] | undefined) ?? []).map((p) => ({
      ...p,
      review: { state: 'confirmed', by: 'e2e', at: new Date().toISOString(), note: null },
    }));
    await route.fulfill({ response: res, json: { ...body, status: 'review', points } });
  });
  await page.route(/\/api\/v1\/jobs\/[^/]+\/approve$/, (route) =>
    problem(route, 409, '이미 승인된 작업입니다', '시험용 409'),
  );
  await page.goto(`/jobs/${job!.jobId}/review`);
  const open = page.getByRole('button', { name: /승인/ }).last();
  await expect(open).toBeEnabled({ timeout: 30_000 });
  await open.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '승인하고 연결' }).click();
  await expect(page.locator(':focus')).toHaveAttribute('role', 'alert');
});

test.describe('실시간 알림이 반복해서 말하지 않는다', () => {
  async function countAnnouncements(page: import('@playwright/test').Page, ms: number) {
    await page.evaluate(() => {
      const w = window as unknown as { __live: number };
      w.__live = 0;
      const live = document.querySelectorAll('[role="status"],[role="alert"],[aria-live]');
      const observer = new MutationObserver(() => (w.__live += 1));
      live.forEach((el) =>
        observer.observe(el, { childList: true, subtree: true, characterData: true }),
      );
      // 새로 생기는 alert도 센다
      new MutationObserver((records) => {
        for (const r of records)
          r.addedNodes.forEach((n) => {
            if (n instanceof HTMLElement && n.matches('[role="alert"]')) w.__live += 1;
          });
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.waitForTimeout(ms);
    return page.evaluate(() => (window as unknown as { __live: number }).__live);
  }

  test('처리 진행 목록이 계속 실패해도 경고는 한 번', async ({ page }) => {
    await failAllApi(page);
    await page.goto('/jobs');
    await expect(page.getByRole('alert').first()).toBeVisible({ timeout: 30_000 });
    expect(await countAnnouncements(page, 20_000)).toBeLessThanOrEqual(1);
  });

  test('위치 지정 화면의 상태 문장은 수신 시각마다 다시 읽히지 않는다', async ({ page }) => {
    const jobs = await json<{ items: Job[] }>(page.request, `${API}/jobs?limit=50`);
    const job = jobs.items.find((j) => j.type === 'integration' && j.status === 'approved');
    test.skip(!job, '서버에 승인된 연동 작업이 없음');
    await page.goto(`/jobs/${job!.jobId}/complete`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({
      timeout: 30_000,
    });
    await page.waitForTimeout(3_000);
    expect(await countAnnouncements(page, 12_000)).toBeLessThanOrEqual(1);
  });
});

test('위치 지정 도면에서 Enter를 누르면 핀이 가운데에 놓이고 위치를 말한다', async ({ page }) => {
  const jobs = await json<{ items: Job[] }>(page.request, `${API}/jobs?limit=50`);
  const job = jobs.items.find((j) => j.type === 'integration' && j.status === 'approved');
  test.skip(!job, '서버에 승인된 연동 작업이 없음');
  await page.evaluate(() => localStorage.clear()).catch(() => undefined);
  await page.goto(`/jobs/${job!.jobId}/complete`);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
  const map = page.getByRole('button', { name: /설비 위치 선택 도면/ });
  await map.focus();
  await page.keyboard.press('Enter');
  const describedBy = await map.getAttribute('aria-describedby');
  expect(describedBy).toBeTruthy();
  const text = await page.locator(`[id="${describedBy!.split(' ')[0]}"]`).innerText();
  expect(text).toMatch(/가로 50 · 세로 50/);
});
