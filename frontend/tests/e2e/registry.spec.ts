// 등록부 — 버전 보기(F2) · 장치 자동 인식(F3, 가상 미터에 Modbus 43번) · 이 프로파일로 연결(F4). AI 없이 돈다.
import { API, demoProfileId, e2eName, expect, json, test } from './support';

test('등록부 버전을 골라 보고, 가상 미터를 자동 인식해 그 프로파일로 연결한다', async ({
  page,
}) => {
  await page.goto(`/registry/${await demoProfileId(page)}`);
  await page.getByLabel('확인할 버전').selectOption('1');
  await expect(page.getByRole('heading', { name: /v1 포인트 목록/ })).toBeVisible();

  await page.goto('/registry');
  await page.getByText('새 장치 자동 인식').click();
  await page.getByLabel('IP / 호스트').fill('127.0.0.1');
  await page.getByLabel('포트').fill('5020');
  const name = e2eName('등록부 연결');
  await page.getByLabel('설비 이름').fill(name);
  await page.getByLabel('층').fill('B1');
  await page.getByRole('button', { name: '장치 자동 인식' }).click();
  // 가상 미터가 43번(장치 식별)에 LS ELECTRIC · GIMAC1000으로 답한다 (목록의 같은 이름과 구분: 방법 modbus_43)
  await expect(page.getByText('LS ELECTRIC · GIMAC1000 · modbus_43')).toBeVisible({
    timeout: 30_000,
  });
  // 후보 = 비교 키(공백 · 대소문자 · 기호 무시)로 제조사 · 모델이 같은 등록부 프로파일 — 데모 설비의 프로파일도 들어 있다
  await expect(
    page.getByRole('link', { name: new RegExp(`^${await demoProfileId(page)} · v`) }),
  ).toBeVisible();
  const connect = page.getByRole('button', { name: '이 프로파일로 연결' }).first();
  await expect(connect).toBeEnabled();
  await connect.click();
  await expect(page).toHaveURL(/\/bms\?device=/);
  const id = new URL(page.url()).searchParams.get('device')!;
  const list = await json<{ items: { deviceId: string; name: string; floor: string }[] }>(
    page.request,
    `${API}/devices`,
  );
  expect(list.items.find((d) => d.deviceId === id)).toMatchObject({ name, floor: 'B1' });
});
