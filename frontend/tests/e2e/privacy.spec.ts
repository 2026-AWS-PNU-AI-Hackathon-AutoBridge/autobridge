import { expect, test } from '@playwright/test';

test('개인정보처리방침은 로그인 없이 열리고 로그인 화면에서 연결된다', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page).toHaveURL(/\/privacy/);
  await expect(page.getByRole('heading', { name: '개인정보처리방침', level: 1 })).toBeVisible();
  await page.goto('/login');
  await page.getByRole('link', { name: '개인정보처리방침' }).click();
  await expect(page).toHaveURL(/\/privacy$/);
});
