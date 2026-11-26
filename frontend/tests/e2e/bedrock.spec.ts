// 실제 AI(Bedrock)가 있어야 도는 단계 — E2E_BEDROCK=1 pnpm e2e (AWS 로그인 셸).
// 요청 해석(A2) · 연동 파이프라인(A4 → 검토 → 승인) · 운영 Agent 진단(E6) · 제어 제안 승인 · 거절(E4 · E5) ·
// 대화(E1) · 고장 주입 시험 결과(C5 → A5). AI 답은 매번 다르므로 모양 · 흐름만 확인한다.
// 연동 파이프라인 끝까지는 실제 매뉴얼 PDF가 필요하다: E2E_MANUAL_PDF=<경로> (없으면 그 시험만 건너뜀).
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import {
  API,
  DEMO,
  e2eName,
  expect,
  json,
  loginAs,
  needBedrock,
  resetTwin,
  test,
  tinyPdf,
  xsrfHeader,
} from './support';

test.describe.configure({ mode: 'serial' });
test.beforeEach(() => needBedrock());

const MANUAL = process.env.E2E_MANUAL_PDF;

async function upload(page: Page, file: { name: string; buffer: Buffer }) {
  await page.getByLabel('매뉴얼 파일 선택').setInputFiles({ ...file, mimeType: 'application/pdf' });
  await expect(page.getByText(/업로드 완료/)).toBeVisible({ timeout: 60_000 });
}

test('요청 해석(A2): 후보 포인트 · 질문을 서버 값으로 그리고, 연동 시작(A4)에 고른 값을 그대로 보낸다', async ({
  page,
}) => {
  await page.goto('/request');
  await page.getByLabel('IP / 호스트').fill('127.0.0.1');
  await page.getByLabel('포트', { exact: true }).fill('5020');
  await page.getByLabel('설비 이름 *', { exact: true }).fill(e2eName('해석'));
  await upload(page, {
    name: 'manual.pdf',
    buffer: MANUAL
      ? fs.readFileSync(MANUAL)
      : tinyPdf('30001 Voltage avg float32 V; 30003 Current avg float32 A'),
  });
  await page.getByLabel('원하는 연동 요청 *', { exact: true }).fill('전압, 전류를 연결해 줘');
  await page.getByLabel('원하는 연동 요청 *', { exact: true }).press('Enter');
  const panel = page.getByRole('complementary', { name: '요청 이해 결과' });
  await expect(panel).toHaveAttribute('data-interpretation-state', 'ready', { timeout: 120_000 });
  // 후보 포인트 카드(A2 candidatePoints) — 요청 · 추천은 켜고 후보는 끈 채로 그린다
  const cards = panel.getByRole('button', { name: / · (요청|추천|후보)$/ });
  await expect(cards.first()).toBeVisible();
  for (const card of await panel.getByRole('button', { name: / · 후보$/ }).all())
    await expect(card).toHaveAttribute('aria-pressed', 'false');
  const created = page.waitForRequest(
    (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/jobs',
  );
  await page.getByRole('button', { name: '연동 시작 →', exact: true }).click();
  const body = (await created).postDataJSON();
  expect(body.connection).toMatchObject({ host: '127.0.0.1', port: 5020 });
  expect(body.wanted.length).toBeGreaterThan(0);
  await expect(page).toHaveURL(/\/jobs\/job_/);
});

test('연동 끝까지: 매뉴얼 → 파이프라인 → 검토(B1 · B2) → 승인(B3 siteChecks) → 위치(C6) → 산출물(B4)', async ({
  page,
  browser,
}) => {
  test.skip(!MANUAL, '실제 매뉴얼 PDF가 필요 — E2E_MANUAL_PDF=<경로>');
  test.setTimeout(1_200_000);
  await page.goto('/request');
  await page.getByLabel('IP / 호스트').fill('127.0.0.1');
  await page.getByLabel('포트', { exact: true }).fill('5020');
  const name = e2eName('연동');
  await page.getByLabel('설비 이름 *', { exact: true }).fill(name);
  await upload(page, { name: path.basename(MANUAL!), buffer: fs.readFileSync(MANUAL!) });
  await page
    .getByLabel('원하는 연동 요청 *', { exact: true })
    .fill('전압, 전류, 유효전력, 누적 전력량을 연결해 줘');
  await page.getByLabel('원하는 연동 요청 *', { exact: true }).press('Enter');
  const panel = page.getByRole('complementary', { name: '요청 이해 결과' });
  await expect(panel).toHaveAttribute('data-interpretation-state', 'ready', { timeout: 120_000 });
  await page.getByRole('button', { name: '연동 시작 →', exact: true }).click();
  await expect(page).toHaveURL(/\/jobs\/job_[^/]+$/);
  const jobId = new URL(page.url()).pathname.split('/')[2];
  // 처리 진행: 단계가 차례로 진행되고 내부 작업 ID는 본문에 드러내지 않는다
  const stages = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '처리 단계' }) });
  await expect(stages.getByRole('button').first()).toHaveClass(/running|done/);
  await expect(page.locator('.ab-context')).not.toContainText(jobId);
  // 검토 대기(review)가 되면 화면이 검토로 옮겨 간다
  await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}/review`), { timeout: 900_000 });

  type Job = {
    reviewLeft: number;
    points: { pointId: string; labelKo: string; confidence: string; reviewStatus: string }[];
  };
  const job = await json<Job>(page.request, `${API}/jobs/${jobId}?include=points`);
  const pending = job.points.filter(
    (p) => p.confidence === 'review' && p.reviewStatus === 'pending',
  );
  // 근거(B1): 표 줄을 누르면 매뉴얼 원문 근거가 보인다
  await page.getByRole('row').filter({ hasText: job.points[0].labelKo }).first().click();
  await expect(page.locator('.ab-evidence blockquote')).not.toBeEmpty();

  // 일반 멤버는 같은 작업을 최종 승인할 수 없다(화면 · 서버 모두)
  const member = await browser.newPage();
  await loginAs(member, 'member');
  await member.goto(`/jobs/${jobId}/review`);
  await expect(member.getByRole('button', { name: '승인하고 연결', exact: true })).toBeDisabled();
  await member.close();

  // 실제 매뉴얼은 확인 필요 항목이 수백 개다(GIMAC 282개 — EX 전용 · 형식 확인). 화면으로는 앞 3개를
  // (수정 1 · 확인 2) 하고, 나머지는 화면이 보내는 것과 같은 B2 요청으로 마저 확인한다.
  for (const [i, p] of pending.slice(0, 3).entries()) {
    await page.goto(`/jobs/${jobId}/review?point=${p.pointId}`);
    if (i === 0) {
      await page.getByRole('button', { name: '변환 설정 수정' }).click();
      await page.getByRole('button', { name: '수정 저장' }).click();
    } else {
      await page.getByLabel('근거와 변환 설정을 확인했어요.').check();
      await page.getByRole('button', { name: '이 항목 확인 완료' }).click();
    }
    await expect(page.getByRole('row').filter({ hasText: p.labelKo }).first()).not.toContainText(
      '확인 필요',
    );
  }
  for (const p of pending.slice(3)) {
    const r = await page.request.post(`${API}/jobs/${jobId}/review`, {
      headers: { ...(await xsrfHeader(page)), 'Idempotency-Key': crypto.randomUUID() },
      data: { pointId: p.pointId, decision: 'ok', changes: null, note: null },
    });
    expect(r.ok(), `B2 ${p.pointId} ${r.status()}`).toBe(true);
  }
  expect((await json<Job>(page.request, `${API}/jobs/${jobId}`)).reviewLeft).toBe(0);
  // API로 확인한 항목은 화면이 모르므로 다시 불러 남은 확인 0(승인 버튼 켜짐)을 받는다
  await page.reload();
  await expect(page.getByRole('button', { name: '승인하고 연결', exact: true })).toBeEnabled();

  const reviewUrl = page.url();
  await page.getByRole('tab', { name: '현장 확인 항목' }).click();
  await page.getByLabel('Giga 카운터의 곱셈값').check();
  const approval = page.waitForRequest(
    (r) => r.method() === 'POST' && new URL(r.url()).pathname.endsWith('/approve'),
  );
  await page.getByRole('button', { name: '승인하고 연결', exact: true }).click();
  // 확인 대화 상자의 확정 버튼도 무엇을 하는지 말한다("승인하고 연결")
  await page
    .getByRole('dialog', { name: '승인하고 연결' })
    .getByRole('button', { name: '승인하고 연결', exact: true })
    .click();
  expect(
    (await approval).postDataJSON().siteChecks.find((c: { id: string }) => c.id === 'giga'),
  ).toMatchObject({ checked: true });
  await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}/complete`), { timeout: 120_000 });

  const plan = page.getByRole('button', { name: /설비 위치 선택 도면/ });
  const box = (await plan.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6);
  await page.getByRole('button', { name: '위치 확정하고 BMS 현황 보기' }).click();
  await expect(page).toHaveURL(/\/bms\?device=/);
  const deviceId = new URL(page.url()).searchParams.get('device')!;
  const list = await json<{
    items: { deviceId: string; location: { floor: string; x: number } | null }[];
  }>(page.request, `${API}/devices`);
  expect(list.items.find((d) => d.deviceId === deviceId)?.location?.x).toBeGreaterThan(0);

  // 승인 뒤: 현장 확인 체크가 A5 siteChecks로 다시 그려지고, 산출물 ZIP(B4)을 받는다
  await page.goto(reviewUrl);
  await page.getByRole('tab', { name: '현장 확인 항목' }).click();
  await expect(page.getByLabel('Giga 카운터의 곱셈값')).toBeChecked();
  await expect(page.getByLabel('Giga 카운터의 곱셈값')).toBeDisabled();
  const zip = page.waitForEvent('download');
  await page.getByRole('button', { name: '↓ 산출물 ZIP', exact: true }).click();
  expect((await zip).suggestedFilename()).toBe('autobridge-artifacts.zip');

  // 처리 진행 목록 · 검사 기록(D1 reports) · Agent 기록(A7 · A6)에 이 작업이 있다
  await page.goto('/jobs');
  await page.getByLabel('작업 검색').fill(name);
  await expect(
    page.locator('#app-content').getByRole('link', { name: new RegExp(name) }),
  ).toHaveCount(1);
  await page.goto('/records');
  await expect(page.getByRole('rowheader', { name: new RegExp(jobId) })).toBeVisible();
  await page.goto(`/agent/${jobId}`);
  await expect(
    page.locator('button[aria-expanded="true"]').filter({ hasText: jobId }),
  ).toBeVisible();
});

test('운영 Agent 진단(E6 → A5 → E2): 경보를 건 데모 미터를 새로 진단하면 원인 · 권고가 서버 리포트로 보인다', async ({
  page,
}) => {
  test.setTimeout(300_000);
  // 역률 경보 비트(3)를 걸어 진단할 이상을 만든다
  const r = await page.request.put(`${API}/twin/${DEMO.id}`, {
    headers: { ...(await xsrfHeader(page)), 'Idempotency-Key': crypto.randomUUID() },
    data: { alarmBits: 8 },
  });
  expect(r.ok()).toBe(true);
  try {
    await page.goto('/control');
    await page.getByRole('button', { name: '설비 진단' }).click();
    const card = page
      .locator('li', { has: page.getByRole('heading', { name: new RegExp(DEMO.name) }) })
      .first();
    await expect(card).toBeVisible({ timeout: 60_000 });
    await card.getByRole('button', { name: /다시 진단|진단 요청/ }).click();
    await expect(card.getByText('완료').first()).toBeVisible({ timeout: 240_000 });
    await expect(card.getByRole('heading', { name: '가능한 원인 (추정)' })).toBeVisible();
  } finally {
    await resetTwin(page);
  }
});

type ControlRequest = {
  requestId: string;
  deviceId: string;
  status: string;
  expiresAt: string | null;
  readback: { maxDemandW: number } | null;
  audit: { action: string }[];
};

const controlRequests = async (page: Page) =>
  (await json<{ items: ControlRequest[] }>(page.request, `${API}/control-requests`)).items;

/**
 * 대기 중인 제어 제안 하나 — 없으면 데모 미터의 운영 Agent(E1 대화)에게 MAX DEMAND W RESET 제안을 청한다.
 * AI 답은 매번 다르지만 제안은 propose_control 한 번으로 만들어진다(createdRequestId).
 */
async function pendingRequest(page: Page): Promise<ControlRequest> {
  // 결정 마감(expiresAt, 생성 + 30분)이 5분 넘게 남은 것만 — 지난 제안은 화면이 결정을 막는다
  const ready = (await controlRequests(page)).find(
    (r) =>
      r.status === 'pending' &&
      r.deviceId === DEMO.id &&
      !!r.expiresAt &&
      Date.parse(r.expiresAt) > Date.now() + 5 * 60_000,
  );
  if (ready) return ready;
  const r = await page.request.post(`${API}/chat`, {
    headers: { ...(await xsrfHeader(page)), 'Idempotency-Key': crypto.randomUUID() },
    data: {
      prompt: '최대 수요전력(MAX DEMAND W) 리셋을 제안해 줘',
      screen: 'control',
      jobId: null,
      deviceId: DEMO.id,
    },
  });
  expect(r.status(), 'E1 대화 접수').toBe(202);
  const { jobId } = (await r.json()) as { jobId: string };
  let created: string | null = null;
  await expect
    .poll(
      async () => {
        const job = await json<{ status: string; result?: { createdRequestId?: string | null } }>(
          page.request,
          `${API}/jobs/${jobId}`,
        );
        created = job.result?.createdRequestId ?? null;
        return job.status;
      },
      { timeout: 240_000, intervals: [3_000] },
    )
    .toBe('done');
  expect(created, '운영 Agent가 제어 제안을 만들지 않았습니다').toBeTruthy();
  return (await controlRequests(page)).find((c) => c.requestId === created)!;
}

test('제어 제안(E3)을 거절하면 사유가 감사 기록에 남고 거절 알림(E5 control_rejected)이 온다', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const pending = await pendingRequest(page);
  await page.goto('/control');
  await page.getByRole('button', { name: '승인 대기' }).click();
  const queue = page.getByRole('region', { name: '제어 제안 승인' });
  const row = queue.locator('li', { hasText: pending!.requestId });
  await expect(row).toContainText(/만료까지 \d+:\d\d/);
  await row.getByRole('button', { name: '거절', exact: true }).click();
  await row.getByLabel(/거절 사유/).fill('현장 점검 뒤 다시 제안');
  const decided = page.waitForRequest((r) => r.url().includes('/decision'));
  await row.getByRole('button', { name: '거절 확정' }).click();
  expect((await decided).postDataJSON()).toEqual({
    decision: 'reject',
    note: '현장 점검 뒤 다시 제안',
  });
  await page.getByRole('tab', { name: /처리 이력/ }).click();
  await expect(queue.locator('li', { hasText: pending!.requestId })).toContainText(
    '거절 사유: 현장 점검 뒤 다시 제안',
  );
  await expect
    .poll(async () =>
      (
        await json<{ items: { type: string; deviceId: string | null }[] }>(
          page.request,
          `${API}/notifications`,
        )
      ).items.some((n) => n.type === 'control_rejected' && n.deviceId === pending!.deviceId),
    )
    .toBe(true);
});

test('제어 제안(E3)을 승인하면(E4) 게이트웨이가 쓰고 다시 읽어 완료되고, 처리 이력에 세 단계가 모두 끝난다', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const pending = await pendingRequest(page);
  await page.goto('/control');
  await page.getByRole('button', { name: '승인 대기' }).click();
  const queue = page.getByRole('region', { name: '제어 제안 승인' });
  const row = queue.locator('li', { hasText: pending.requestId });
  await row.getByRole('button', { name: '승인', exact: true }).click();
  const decided = page.waitForRequest((r) => r.url().includes('/decision'));
  await row.getByRole('button', { name: '승인 확정' }).click();
  expect((await decided).postDataJSON()).toMatchObject({ decision: 'approve' });
  // 게이트웨이: MAX DEMAND W RESET(5번 명령) 쓰기 → 30147번 MAX 디멘드 유효전력을 다시 읽어 W로 알림
  await expect
    .poll(
      async () =>
        (await controlRequests(page)).find((c) => c.requestId === pending.requestId)?.status,
      { timeout: 60_000 },
    )
    .toBe('done');
  const done = (await controlRequests(page)).find((c) => c.requestId === pending.requestId)!;
  expect(done.readback).toEqual({ maxDemandW: 0 });
  expect(done.audit.map((a) => a.action)).toEqual(
    expect.arrayContaining(['approved', 'written', 'readback_ok']),
  );
  await page.reload();
  await page.getByRole('tab', { name: /처리 이력/ }).click();
  const steps = queue
    .locator('li', { hasText: pending.requestId })
    .getByRole('list', { name: '실행 단계' });
  await expect(steps.locator('li[data-state="done"]')).toHaveCount(3);
});

test('대화(E1): AI 사이드바에서 질문하면 AI 답이 대화 내역에 남고 닫았다 열어도 유지된다', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'AI에게 묻기', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'AI 챗봇 대화' });
  await page.getByRole('button', { name: '확인이 필요한 설비는?' }).click();
  await page.getByRole('button', { name: '질문 보내기', exact: true }).click();
  await expect(chat.getByText('현재 확인이 필요한 설비를 알려줘', { exact: true })).toBeVisible();
  const log = page.getByRole('log', { name: '대화 내역' });
  // 질문 뒤에 AI 답이 붙을 때까지 (질문 앞의 첫 안내 글은 답이 아님)
  await expect
    .poll(
      async () =>
        ((await log.innerText()).split('현재 확인이 필요한 설비를 알려줘')[1] ?? '')
          .replace('AutoBridge AI', '')
          .replace('답변을 준비하고 있습니다…', '')
          .trim(),
      { timeout: 150_000 },
    )
    .not.toBe('');
  await expect(log).not.toContainText(/요청을 처리하지 못했습니다/);
  const before = await log.innerText();
  await page.getByRole('button', { name: 'AI 대화 닫기' }).click();
  await page.getByRole('button', { name: 'AI에게 묻기', exact: true }).click();
  // innerText끼리 비교 (toHaveText는 줄바꿈을 지운 textContent와 비교해 같은 내역도 다르다고 봄)
  await expect.poll(() => log.innerText()).toBe(before);
});

test('고장 주입 시험(C5 → A5): 독립 시험이 일부러 넣은 매핑 오류를 검출한다', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/control');
  await page.getByRole('button', { name: '경보 · 시연' }).click();
  const sim = page.getByRole('region', { name: '가상 미터 시연' });
  await sim.getByLabel('대상 미터').selectOption({ label: `1층 · ${DEMO.name}` });
  await sim.getByRole('button', { name: '고장 주입 시험 시작' }).click();
  const result = sim
    .locator('[data-status]')
    .filter({ hasText: /오류 검출|미검출|확인 불가/ })
    .first();
  await expect(result).toBeVisible({ timeout: 240_000 });
  await expect(result).toContainText('오류 검출');
});
