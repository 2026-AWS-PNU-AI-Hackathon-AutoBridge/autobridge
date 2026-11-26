import { describe, expect, it } from 'vitest';
import { safeHttpUrl, safeNext } from './safeUrl';

describe('외부 링크 주소 검사', () => {
  it('http(s)만 통과시킨다', () => {
    expect(safeHttpUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,<b>x</b>')).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
});

describe('로그인 뒤 돌아갈 주소', () => {
  it('같은 사이트의 경로만 받는다', () => {
    expect(safeNext('/jobs/a?point=x')).toBe('/jobs/a?point=x');
    for (const s of ['//evil.com', 'https://evil.com', '/\\evil.com'])
      expect(safeNext(s)).toBe('/');
  });
});
