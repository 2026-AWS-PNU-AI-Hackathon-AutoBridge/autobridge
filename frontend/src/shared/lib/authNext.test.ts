import { expect, it } from 'vitest';
import { rememberNext, takeNext } from './authNext';

it('Google 로그인 전에 보던 화면을 한 번만 돌려준다', () => {
  rememberNext('/jobs/abc/review?tab=2');
  expect(takeNext()).toBe('/jobs/abc/review?tab=2');
  expect(takeNext()).toBeNull();
  rememberNext('//evil.com');
  expect(takeNext()).toBeNull();
});
