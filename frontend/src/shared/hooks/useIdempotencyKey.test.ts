import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useIdempotencyKey } from './useIdempotencyKey';

it('한 번의 쓰기 의도는 reset 전까지 같은 키를 쓴다', () => {
  const { result } = renderHook(() => useIdempotencyKey());
  const a = result.current.get();
  expect(result.current.get()).toBe(a);
  result.current.reset();
  expect(result.current.get()).not.toBe(a);
});
