// 연동 요청 화면 — 업로드(A1 미리 서명 PUT)와 요청 확정 규칙. 확정(A2 해석)부터는 AI가 답하므로 bedrock.spec.ts.
import { BEDROCK, e2eName, expect, test, tinyPdf } from './support';

test('매뉴얼을 실제 저장소에 올리고, 요청 문장은 Enter로만 확정한다(입력 중 · 줄바꿈 · IME는 확정하지 않음)', async ({
  page,
}) => {
  let interpretations = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/requests/interpret') interpretations++;
  });
  await page.goto('/request');
  await expect(page.getByRole('tablist', { name: '요청 작성 단계' })).toHaveCount(0);
  await page.getByLabel('설비 이름 *', { exact: true }).fill(e2eName('요청 확정'));
  await page.getByLabel('매뉴얼 파일 선택').setInputFiles({
    name: 'manual.pdf',
    mimeType: 'application/pdf',
    buffer: tinyPdf('Communication default: baud 38400 parity none slave 1'),
  });
  await expect(page.getByText(/업로드 완료/)).toBeVisible();

  const request = page.getByLabel('원하는 연동 요청 *', { exact: true });
  const panel = page.getByRole('complementary', { name: '요청 이해 결과' });
  const start = page.getByRole('button', { name: '연동 시작 →', exact: true });
  await request.fill('전압, 전류를 연결해 줘');
  // 입력만으로는 해석 요청이 나가지 않는지(자동 확정 없음) 1.2초 동안 지켜본다 — 없음을 확인하는 대기라 조건 대기로 바꿀 수 없다
  await page.waitForTimeout(1200);
  expect(interpretations).toBe(0);
  await expect(panel).toHaveAttribute('data-interpretation-state', 'waiting');
  await expect(start).toBeDisabled();
  await request.press('Shift+Enter');
  await expect(request).toHaveValue('전압, 전류를 연결해 줘\n');
  expect(interpretations).toBe(0);
  await request.dispatchEvent('keydown', {
    key: 'Enter',
    code: 'Enter',
    isComposing: true,
    keyCode: 229,
  });
  expect(interpretations).toBe(0);

  // Enter → 실제 A2. AI가 답하면 ready, AI가 없으면(자격 증명 없음) 오류를 알리고 시작을 막는다
  await request.press('Enter');
  await expect(panel).toHaveAttribute('data-interpretation-state', /ready|error/, {
    timeout: 120_000,
  });
  // 확정 한 번 = 해석 요청 한 번. 다만 AI가 바빠 504(시간 초과)가 오면 화면이 두 번까지 다시 묻는다(retryQuery)
  const confirmed = interpretations;
  expect(confirmed).toBeGreaterThanOrEqual(1);
  expect(confirmed).toBeLessThanOrEqual(3);
  if ((await panel.getAttribute('data-interpretation-state')) === 'ready') {
    await expect(start).toBeEnabled();
  } else {
    expect(BEDROCK, 'E2E_BEDROCK=1인데 A2 해석이 실패했습니다').toBe(false);
    await expect(panel.getByRole('alert')).toBeVisible();
    await expect(start).toBeDisabled();
  }

  // 문장을 고치면 다시 확정을 기다린다
  await request.fill('전력량도 추가해 줘');
  await expect(panel).toHaveAttribute('data-interpretation-state', 'waiting');
  await expect(start).toBeDisabled();
  await request.fill('   ');
  await request.press('Enter');
  await expect(start).toBeDisabled();
  expect(interpretations).toBe(confirmed); // 고치거나 빈 문장으로 Enter해도 다시 묻지 않음
});
