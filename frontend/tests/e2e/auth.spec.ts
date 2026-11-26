// 로그인 · 역할 — backend local 프로필의 개발용 로그인(dev-login, 역할 선택)과 실제 세션 · 권한.
import { expect, test } from '@playwright/test';
import { API, demoProfileId, json, watch } from './support';

const ROUTES = [
  '/request',
  '/jobs',
  '/review',
  '/bms',
  '/tests',
  '/agent',
  '/control',
  '/records',
  '/registry',
];

test('로그인 전에는 로그인 화면, 개발용 로그인 · 관리자로 들어가 모든 화면이 뜨고 로그아웃된다', async ({
  page,
}) => {
  const bad = watch(page);
  await page.goto('/request');
  await expect(page).toHaveURL(/\/login\?next=/);
  await expect(page.getByRole('button', { name: 'Google로 로그인' })).toBeVisible();
  await page.getByRole('button', { name: '개발용 로그인 · 관리자' }).click();
  // 로그인 뒤 원래 가려던 화면으로
  await expect(page).toHaveURL(/\/request$/);
  expect((await json<{ role: string }>(page.request, `${API}/me`)).role).toBe('admin');
  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: '운영 대시보드', exact: true }),
  ).toBeVisible();
  for (const path of [...ROUTES, `/registry/${await demoProfileId(page)}`]) {
    await page.goto(path);
    await expect(page.locator('h1'), path).toBeVisible();
    await expect(page.locator('body')).not.toContainText('시작하지 못했습니다');
  }
  await page.getByRole('button', { name: '사용자 프로필' }).click();
  await page.getByRole('button', { name: '로그아웃' }).click();
  await expect(page).toHaveURL(/\/login(?:\?next=)?/);
  await page.goto('/request');
  await expect(page).toHaveURL(/\/login\?next=/);
  expect(bad, '예상하지 못한 콘솔 오류 · 실패한 요청').toEqual([]);
});

test('개발용 로그인 · 일반 멤버는 role=member이고, 관리자 기능(F4 등록부 연결)은 화면과 서버 모두 막는다', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByRole('button', { name: '개발용 로그인 · 일반 멤버' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: '운영 대시보드', exact: true }),
  ).toBeVisible();
  expect((await json<{ role: string }>(page.request, `${API}/me`)).role).toBe('member');

  // 화면: 장치 자동 인식(F3)은 되지만 "이 프로파일로 연결"(F4)은 관리자만
  await page.goto('/registry');
  await page.getByText('새 장치 자동 인식').click();
  await page.getByLabel('IP / 호스트').fill('127.0.0.1');
  await page.getByLabel('포트').fill('5020');
  await page.getByLabel('설비 이름').fill('멤버 권한 시험');
  await page.getByRole('button', { name: '장치 자동 인식' }).click();
  const connect = page.getByRole('button', { name: '이 프로파일로 연결' }).first();
  await expect(connect).toBeVisible({ timeout: 30_000 });
  await expect(connect).toBeDisabled();

  // 서버: F4 · B3 · E4는 관리자만 (SecurityConfig) — 멤버 세션이면 403
  const xsrf = (await page.context().cookies()).find((c) => c.name === 'XSRF-TOKEN');
  const r = await page.request.post(`${API}/devices`, {
    headers: {
      'X-XSRF-TOKEN': decodeURIComponent(xsrf?.value ?? ''),
      'Idempotency-Key': crypto.randomUUID(),
    },
    data: {},
  });
  expect(r.status()).toBe(403);
});
