// 접근성 e2e 공용 도구 — axe 검사, Tab 순회(보이지 않는 정지점 찾기), 시험용 응답 바꿔치기.
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page, Route } from '@playwright/test';

import { expect } from './support';

export const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'];

/** 지금 화면을 axe로 검사한다. 위반이 있으면 규칙 id와 요소를 보이며 실패한다 */
export async function axe(page: Page, what: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const found = violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 5),
  }));
  expect(found, `${what} 접근성 위반`).toEqual([]);
}

/** 화면을 열고 제목(h1 등)이 보일 때까지 기다린 뒤 axe로 검사한다 */
export async function audit(page: Page, path: string, ready: string | RegExp) {
  await page.goto(path);
  await expect(page.getByRole('heading', { name: ready }).first()).toBeVisible({
    timeout: 30_000,
  });
  // 늦게 그려지는 조회 결과 · 차트가 자리 잡을 때까지
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await axe(page, path);
}

/** 포커스를 받은 요소 한 개의 모습 */
type Stop = { html: string; visible: boolean; outlined: boolean; body: boolean };

async function activeStop(page: Page): Promise<Stop> {
  return page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    if (!active || active === document.body)
      return { html: 'body', visible: true, outlined: true, body: true };
    // 파일 입력은 보이는 버튼(label) 위에 투명하게 겹쳐 있다 — 보이는 것과 포커스 표시는 label로 본다
    const el =
      active instanceof HTMLInputElement && active.type === 'file'
        ? (active.closest('label') ?? active)
        : active;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    const inViewport =
      r.width > 0 &&
      r.height > 0 &&
      r.bottom > 0 &&
      r.right > 0 &&
      r.top < window.innerHeight &&
      r.left < window.innerWidth;
    // 캔버스 안 대체 내용 · 닫힌 메뉴(inert) · 숨긴 요소는 보이지 않는 정지점이다
    const hidden =
      !!el.closest('canvas') ||
      !!el.closest('[inert]') ||
      s.visibility === 'hidden' ||
      el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false;
    const outlined =
      (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
    return {
      html: active.outerHTML.slice(0, 140),
      visible: inViewport && !hidden,
      outlined,
      body: false,
    };
  });
}

/**
 * Tab을 눌러 target에 포커스가 갈 때까지 (최대 limit번). 지나간 정지점마다 화면 안에 보이고 포커스 표시가 있는지
 * 함께 본다. 포커스가 body로 빠지는 것도 실패로 본다(포커스 사라짐).
 */
export async function tabTo(page: Page, target: Locator, limit = 80) {
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    const stop = await activeStop(page);
    // 첫 Tab은 브라우저가 문서 안으로 들어오는 단계라 body일 수 있다
    if (i === 0 && stop.body) continue;
    expect(stop.body, 'Tab 순서 중 포커스가 body로 빠짐').toBe(false);
    expect(stop.visible, `보이지 않는 정지점: ${stop.html}`).toBe(true);
    expect(stop.outlined, `포커스 표시 없음: ${stop.html}`).toBe(true);
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error(`Tab ${limit}번 안에 닿지 못함: ${target.toString()}`);
}

/**
 * 페이지 맨 앞부터 Tab을 눌러 정지점을 끝까지(또는 limit번) 돌며, 보이지 않거나 포커스 표시가 없는 정지점을
 * 모은다.
 */
export async function invisibleStops(page: Page, limit = 120): Promise<string[]> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  const bad: string[] = [];
  let first: string | null = null;
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    const stop = await activeStop(page);
    if (stop.body && i > 0) break; // 끝까지 돌아 브라우저 밖으로 나감
    if (stop.body) continue;
    if (first === stop.html) break;
    first ??= stop.html;
    if (!stop.visible) bad.push(`보이지 않음: ${stop.html}`);
    else if (!stop.outlined) bad.push(`표시 없음: ${stop.html}`);
  }
  return bad;
}

/** 지금 포커스가 있는 요소의 짧은 설명 */
export async function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return 'body';
    return `${el.tagName.toLowerCase()}:${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 60)}`;
  });
}

/** 계약 Problem 응답 */
export function problem(route: Route, status: number, title: string, detail = title) {
  return route.fulfill({
    status,
    contentType: 'application/problem+json',
    headers: { 'X-Request-Id': `req_e2e_${status}` },
    body: JSON.stringify({ type: 'about:blank', title, status, detail }),
  });
}

/** 로그인 정보(G1) · 로그아웃 말고 모든 API를 503으로 */
export async function failAllApi(page: Page) {
  await page.route('**/api/v1/**', (route) => {
    const url = route.request().url();
    if (/\/api\/v1\/(me|auth\/)/.test(url)) return route.continue();
    return problem(route, 503, '서비스를 잠시 쓸 수 없습니다', '시험용 503');
  });
}

/** 목록 API를 빈 목록으로 */
export async function emptyLists(page: Page) {
  const empty = (route: Route, extra: Record<string, unknown> = {}) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { items: [], nextCursor: null, ...extra } })
      : route.continue();
  await page.route(/\/api\/v1\/(jobs|devices|registry|notifications)(\?.*)?$/, (r) => empty(r));
  await page.route(/\/api\/v1\/control-requests(\?.*)?$/, (r) => empty(r, { blocked: [] }));
}

/** 제어 제안 한 건(대기 중)을 목록에 넣는다. 데모 설비에 붙인다 */
export async function onePendingControl(page: Page, deviceId: string, deviceName: string) {
  const now = new Date();
  const item = {
    requestId: 'cr_e2e_a11y_0001',
    deviceId,
    command: {
      name: 'MAX DEMAND W RESET',
      register: 1101,
      address: 1100,
      fc: 5,
      value: 65280,
    },
    reason: '시험용: 월 점검 후 최대 수요전력 초기화',
    evidence: { page: 1, row: 16, text: '1101 1100 2 MAX DEMAND W RESET - - F001 W -' },
    impact: '최대 수요전력 기록만 0. 누적 전력량은 그대로',
    risk: 'high',
    status: 'pending',
    proposedBy: 'ops-agent',
    decidedBy: null,
    readback: null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    audit: [{ ts: now.toISOString(), actor: 'ops-agent', action: 'proposed', detail: null }],
    expiresAt: new Date(now.getTime() + 30 * 60_000).toISOString(),
    deviceName,
    floor: '1F',
    version: 1,
  };
  await page.route(/\/api\/v1\/control-requests(\?.*)?$/, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { items: [item], blocked: [] } })
      : route.continue(),
  );
  return item;
}
