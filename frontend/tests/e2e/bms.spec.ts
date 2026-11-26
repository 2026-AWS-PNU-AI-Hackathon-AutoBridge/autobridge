// BMS · 가상 미터 시연 — 데모 가상 미터(scripts/local_seed.py)를 실제 C1 · C2 · C4 · C5 · C7 · E7로 조작한다. AI 없이 돈다.
import { API, DEMO, expect, json, resetTwin, test } from './support';
import type { Page } from '@playwright/test';

type Device = {
  deviceId: string;
  name: string;
  status: string;
  alarmAck: { by: string } | null;
};
type Twin = { desired: { volt: number; alarmBits: number; comm?: string } };

const devices = async (page: Page) =>
  (await json<{ items: Device[] }>(page.request, `${API}/devices`)).items;
const demo = async (page: Page) => (await devices(page)).find((d) => d.deviceId === DEMO.id)!;

/** 진단 · 제어 › 경보 · 시연 탭의 가상 미터 시연 패널, 대상 미터 = 데모 미터 */
async function openSim(page: Page) {
  await page.goto('/control');
  await page.getByRole('button', { name: '경보 · 시연' }).click();
  const sim = page.getByRole('region', { name: '가상 미터 시연' });
  await sim.getByLabel('대상 미터').selectOption({ label: `1층 · ${DEMO.name}` });
  return sim;
}

test.describe.configure({ mode: 'serial' });
test.afterEach(async ({ page }) => resetTwin(page));

test('1층 설비에 데모 미터가 보이고 C2 최신 전압이 온다', async ({ page }) => {
  await page.goto('/bms');
  await expect(page.getByRole('status').filter({ hasText: '갱신 실패' })).toHaveCount(0);
  await page.getByRole('button', { name: /^1층 설비/ }).click();
  await expect(page.getByRole('heading', { name: '1층 설비' })).toBeVisible();
  await expect(page.getByText(DEMO.name).first()).toBeVisible();
  await expect
    .poll(async () => (await page.request.get(`${API}/devices/${DEMO.id}/points`)).status(), {
      timeout: 30_000,
    })
    .toBe(200);
  const points = await json<{ volt: number }>(page.request, `${API}/devices/${DEMO.id}/points`);
  expect(points.volt).toBeGreaterThan(100);
});

test('설비 링크 /bms?device=가 그 설비 상세를 연다', async ({ page }) => {
  await page.goto(`/bms?device=${DEMO.id}&floor=${DEMO.floor}`);
  const detail = page.getByRole('region', { name: '설비 상세' });
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('heading', { level: 2 })).toContainText(DEMO.name);
});

test('C4 전압 · 알람 비트를 서버 가상 미터에 적용하고, 새로고침 뒤 C7로 다시 읽고, 경보를 확인(E7)한 뒤 복구한다', async ({
  page,
}) => {
  let sim = await openSim(page);
  await sim.getByRole('spinbutton').fill('226');
  await sim.getByRole('button', { name: '즉시' }).click();
  // 비트 칸은 숨긴 checkbox를 감싼 label — 사람처럼 label을 누른다
  await sim.locator('label').filter({ hasText: /^3$/ }).click();
  await expect(sim.getByRole('checkbox', { name: '3', exact: true })).toBeChecked();
  await sim.getByRole('button', { name: '가상 미터에 적용' }).click();
  await expect(sim.getByRole('status')).toContainText('적용했습니다');
  await expect(sim.getByText(/전압 .* → 226 V · 알람 비트 \[3\]/).first()).toBeVisible();
  const twin = await json<Twin>(page.request, `${API}/twin/${DEMO.id}`);
  expect(twin.desired).toMatchObject({ volt: 226, alarmBits: 8, comm: 'normal' });

  await page.reload();
  await page.getByRole('button', { name: '경보 · 시연' }).click();
  sim = page.getByRole('region', { name: '가상 미터 시연' });
  await expect(sim.getByText(/알람 비트 \[3\]/).first()).toBeVisible();

  // 경보 비트 3(역률) → 게이트웨이가 읽어 서버가 경보로 판정 → 이상·경보 목록 → 경보 확인(E7)
  const alarms = page.getByRole('region', { name: '이상·경보' });
  await expect(alarms.getByRole('listitem').filter({ hasText: DEMO.name }).first()).toBeVisible({
    timeout: 60_000,
  });
  const ack = alarms.getByRole('button', { name: `${DEMO.name} 경보 확인` });
  if (await ack.count()) {
    await ack.click();
    await expect(
      alarms
        .getByRole('listitem')
        .filter({ hasText: DEMO.name })
        .first()
        .getByText(/확인함 · /),
    ).toBeVisible();
  }
  expect((await demo(page)).alarmAck?.by).toBeTruthy();

  await sim.getByRole('button', { name: '모두 해제' }).click();
  await expect(sim.getByRole('status')).toContainText('원래 값으로 되돌렸습니다');
  expect((await json<Twin>(page.request, `${API}/twin/${DEMO.id}`)).desired.alarmBits).toBe(0);
});

test('예외 시험 · 네트워크 오류: 가상 미터가 답하지 않으면 설비가 통신 끊김이 되고, 정상으로 되돌리면 돌아온다', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const sim = await openSim(page);
  const comm = sim.getByRole('group', { name: '예외 시험' });
  await comm
    .locator('label')
    .filter({ hasText: /^네트워크 오류$/ })
    .click();
  await expect(sim.getByRole('status')).toContainText('통신 고장 "네트워크 오류"');
  expect((await json<Twin>(page.request, `${API}/twin/${DEMO.id}`)).desired.comm).toBe(
    'no_response',
  );
  await expect(sim.getByText(/통신 네트워크 오류/).first()).toBeVisible();
  // 게이트웨이가 값을 못 읽어 telemetry가 끊긴다 → 15초 뒤 offline (DeviceStatusCalculator)
  await expect.poll(async () => (await demo(page)).status, { timeout: 90_000 }).toBe('offline');

  await comm
    .locator('label')
    .filter({ hasText: /^정상$/ })
    .click();
  await expect(sim.getByRole('status')).toContainText('정상으로 되돌렸습니다');
  expect((await json<Twin>(page.request, `${API}/twin/${DEMO.id}`)).desired.comm).toBe('normal');
  await expect.poll(async () => (await demo(page)).status, { timeout: 90_000 }).not.toBe('offline');
});

test('예외 시험 · 빈 데이터: 가상 미터가 0만 보내면 C2 값이 0이 되고, 정상으로 되돌리면 값이 돌아온다', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const sim = await openSim(page);
  const comm = sim.getByRole('group', { name: '예외 시험' });
  const volt = async () =>
    (await json<{ volt: number }>(page.request, `${API}/devices/${DEMO.id}/points`)).volt;
  await comm
    .locator('label')
    .filter({ hasText: /^빈 데이터$/ })
    .click();
  await expect(sim.getByRole('status')).toContainText('통신 고장 "빈 데이터"');
  expect((await json<Twin>(page.request, `${API}/twin/${DEMO.id}`)).desired.comm).toBe('no_data');
  await expect.poll(volt, { timeout: 60_000 }).toBe(0);

  await comm
    .locator('label')
    .filter({ hasText: /^정상$/ })
    .click();
  await expect.poll(volt, { timeout: 60_000 }).toBeGreaterThan(100);
});

test('C5 고장 주입 시험을 시작하면 서버 작업(202)이 생기고 작업 목록에 오른다', async ({
  page,
}) => {
  const sim = await openSim(page);
  const started = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/devices\/[^/]+\/faults$/.test(r.url()),
  );
  await sim.getByRole('button', { name: '고장 주입 시험 시작' }).click();
  const response = await started;
  expect(response.status()).toBe(202);
  const { jobId } = (await response.json()) as { jobId: string };
  await expect(sim.getByRole('status')).toContainText(`고장 주입 시험 ${jobId}`);
  await expect(sim.getByText(new RegExp(jobId)).first()).toBeVisible();
  // 결과(오류 검출 · 미검출)는 수리 Agent까지 갈 수 있어 bedrock.spec.ts에서 본다
});

test('알림(E5)은 서버가 만든 종류만 있다 — 화면 안에서 지어낸 알림이 없다', async ({ page }) => {
  const items = await json<{ items: { type: string }[] }>(page.request, `${API}/notifications`);
  for (const n of items.items)
    expect([
      'alarm',
      'approval',
      'control_approved',
      'control_rejected',
      'job_done',
      'job_failed',
    ]).toContain(n.type);
});
