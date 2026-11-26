import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useStickyError } from './useStickyError';

it('다시 묻는 동안 처음 오류를 붙잡고, 성공하면 놓는다', () => {
  const first = Error('첫 오류');
  const { result, rerender } = renderHook(
    ({ error, recovered }: { error: unknown; recovered: boolean }) =>
      useStickyError(error, recovered),
    { initialProps: { error: null as unknown, recovered: false } },
  );
  expect(result.current).toBeNull();
  rerender({ error: first, recovered: false });
  expect(result.current).toBe(first);
  // 재시도 중(오류가 지워짐) · 다른 오류가 와도 처음 오류 그대로
  rerender({ error: null, recovered: false });
  expect(result.current).toBe(first);
  rerender({ error: Error('두 번째'), recovered: false });
  expect(result.current).toBe(first);
  rerender({ error: null, recovered: true });
  expect(result.current).toBeNull();
  rerender({ error: null, recovered: false });
  expect(result.current).toBeNull();
});
