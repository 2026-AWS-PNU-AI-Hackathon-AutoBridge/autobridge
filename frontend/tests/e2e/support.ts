// 끝까지 시험(e2e) 공용 — 실제 로컬 스택을 상대로 돈다.
// 준비: scripts/dev.sh(저장소 · backend · ai-api · 가상 미터 · 게이트웨이) → 화면은 playwright가 `pnpm dev`(:3000, /api → :8080)로 띄우거나
// 이미 떠 있는 것을 쓴다. 데모 설비(dev_demo_meter_1 · 2)는 scripts/local_demo.py가 실제 매뉴얼을 연동 · 승인해 만든다.
// AI(Bedrock)가 있어야 하는 단계는 E2E_BEDROCK=1일 때만 돈다(needBedrock).
import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';

export const API = '/api/v1';
/** 데모 가상 미터 설비 (scripts/local_demo.py) */
export const DEMO = { id: 'dev_demo_meter_1', name: '데모 · 1층 분전반 전력미터', floor: '1F' };
export const DEMO2 = { id: 'dev_demo_meter_2', name: '데모 · 2층 분전반 전력미터', floor: '2F' };

/**
 * 시험이 만드는 설비 · 작업 이름 — 앞말 "E2E"로 구분하고, 끝나면 globalTeardown(scripts/local_cleanup.py)이
 * 이 앞말의 설비를 지운다(등록부 · 연동 시험이 설비를 계속 늘리지 않게).
 */
export const e2eName = (label: string) => `E2E ${label} ${Date.now() % 100000}`;

/** 데모 설비가 쓰는 등록부 프로파일(실제 매뉴얼 연동으로 만든 prof_job_…) — scripts/local_demo.py */
export async function demoProfileId(page: Page): Promise<string> {
  const list = await json<{ items: { deviceId: string; profileId: string }[] }>(
    page.request,
    `${API}/devices`,
  );
  const id = list.items.find((d) => d.deviceId === DEMO.id)?.profileId;
  expect(id, '데모 설비가 없습니다 — scripts/dev.sh로 띄웠는지 확인').toBeTruthy();
  return id!;
}

/** 실제 AI(Bedrock)를 부르는 단계를 돌릴지 — AWS 로그인이 된 셸에서 E2E_BEDROCK=1 */
export const BEDROCK = process.env.E2E_BEDROCK === '1';

/** Bedrock이 없으면 이유를 남기고 건너뛴다 */
export function needBedrock() {
  test.skip(
    !BEDROCK,
    '실제 AI(Bedrock)가 필요한 단계 — AWS 로그인 뒤 E2E_BEDROCK=1 pnpm e2e로 돌린다',
  );
}

export type Role = 'admin' | 'member';

/**
 * 개발용 로그인(local 프로필 POST /auth/dev-login)을 API로 — G1으로 XSRF-TOKEN 쿠키를 받고 역할을 고른다.
 * page.request는 브라우저와 쿠키를 함께 쓰므로 그 뒤 화면은 로그인된 상태다.
 */
export async function loginAs(page: Page, role: Role = 'admin') {
  await page.request.get(`${API}/me`);
  const xsrf = (await page.context().cookies()).find((c) => c.name === 'XSRF-TOKEN');
  expect(xsrf, 'G1이 XSRF-TOKEN 쿠키를 주지 않았습니다').toBeTruthy();
  const r = await page.request.post(`${API}/auth/dev-login`, {
    headers: { 'X-XSRF-TOKEN': decodeURIComponent(xsrf!.value) },
    data: { role },
  });
  expect(r.ok(), `dev-login ${r.status()} — backend가 local 프로필로 떠 있는지 확인`).toBe(true);
  const me = await json<{ role: string }>(page.request, `${API}/me`);
  expect(me.role).toBe(role);
}

/** 상태를 바꾸는 API 호출(POST · PUT)에 붙일 XSRF 헤더 */
export async function xsrfHeader(page: Page): Promise<Record<string, string>> {
  const xsrf = (await page.context().cookies()).find((c) => c.name === 'XSRF-TOKEN');
  return xsrf ? { 'X-XSRF-TOKEN': decodeURIComponent(xsrf.value) } : {};
}

export async function json<T>(request: APIRequestContext, url: string): Promise<T> {
  const r = await request.get(url);
  expect(r.ok(), `${url} ${r.status()}`).toBe(true);
  return (await r.json()) as T;
}

/** 관리자로 로그인한 채 시작하는 시험 (기본) */
export const test = base.extend<{ role: Role }>({
  role: ['admin', { option: true }],
  page: async ({ page, role }, provide) => {
    await loginAs(page, role);
    await provide(page);
  },
});
export { expect };

/** 계약상 예상한 실패 응답(화면이 처리함) — 그 밖의 4xx/5xx · 콘솔 오류는 버그로 본다 */
const EXPECTED: { why: string; match: (status: number, method: string, url: string) => boolean }[] =
  [
    { why: '로그인 전 G1 401', match: (s, _m, u) => s === 401 && u.endsWith('/api/v1/me') },
    {
      why: 'C2 404 = 아직 측정값 없음',
      match: (s, _m, u) => s === 404 && /\/devices\/[^/]+\/points$/.test(u),
    },
    {
      why: 'E2 404 = 진단 기록 없음',
      match: (s, m, u) => s === 404 && m === 'GET' && /\/devices\/[^/]+\/diagnosis$/.test(u),
    },
    { why: 'C7 409 = 가상 미터가 아닌 설비', match: (s, _m, u) => s === 409 && /\/twin\//.test(u) },
  ];

/** 화면을 보는 동안 콘솔 오류 · 예상하지 못한 실패 응답을 모은다 */
export function watch(page: Page) {
  const bad: string[] = [];
  page.on('response', (r) => {
    const status = r.status();
    if (status < 400) return;
    const url = r.url().split('?')[0];
    const method = r.request().method();
    if (!EXPECTED.some((e) => e.match(status, method, url))) bad.push(`${status} ${method} ${url}`);
  });
  page.on('console', (m) => {
    // 실패한 요청은 위에서 따로 본다(브라우저가 같은 일을 콘솔에도 적음)
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource'))
      bad.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => bad.push(`pageerror: ${e.message}`));
  return bad;
}

/** 글자 한 줄짜리 올바른 PDF (xref 오프셋 포함) — 업로드(A1)를 시험할 때 쓴다 */
export function tinyPdf(text: string): Buffer {
  const stream = `BT /F1 10 Tf 30 700 Td (${text}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** 가상 미터를 원래 값(기준 전압 · 알람 비트 0 · 통신 정상)으로 — 시험끼리 서로 영향을 주지 않게 */
export async function resetTwin(page: Page, deviceId = DEMO.id) {
  const r = await page.request.put(`${API}/twin/${deviceId}`, {
    headers: { ...(await xsrfHeader(page)), 'Idempotency-Key': crypto.randomUUID() },
    data: { reset: true },
  });
  // 가상 미터가 아직 기준 전압을 알리지 않았으면 409 — 원래 값 그대로라 되돌릴 것이 없다
  expect([200, 409], `C4 reset ${r.status()}`).toContain(r.status());
}
