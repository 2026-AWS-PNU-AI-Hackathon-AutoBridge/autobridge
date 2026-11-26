import { useRef } from 'react';

/**
 * 쓰기 요청 하나(사용자의 한 번의 의도)에 멱등 키 하나를 붙인다. 같은 의도를 다시 보내면(재시도 · 두 번 누름)
 * 같은 키가 가서 서버가 한 번만 처리한다. 의도가 끝나면 reset으로 새 키를 받는다.
 */
export function useIdempotencyKey() {
  const key = useRef<string | null>(null);
  return {
    get: () => key.current ?? (key.current = crypto.randomUUID()),
    reset: () => {
      key.current = null;
    },
  };
}
