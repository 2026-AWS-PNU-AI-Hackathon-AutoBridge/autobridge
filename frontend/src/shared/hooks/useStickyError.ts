import { useState } from 'react';

/**
 * 자동으로 다시 묻는 조회의 오류를 성공할 때까지 붙잡아 둔다.
 *
 * React Query는 아직 데이터가 없는 조회를 다시 부를 때 오류를 지우고 pending으로 돌아간다. 그대로 그리면
 * 재시도마다 로딩 ↔ 오류 상자(role=alert)가 번갈아 생겨 화면 낭독기가 같은 경고를 계속 다시 읽는다.
 * 이 훅은 처음 받은 오류를 성공(recovered)할 때까지 그대로 돌려준다 — 오류 상자는 한 번만 생기고 글도 바뀌지 않는다.
 */
export function useStickyError(error: unknown, recovered: boolean): unknown {
  const [shown, setShown] = useState<unknown>(null);
  if (recovered) {
    if (shown !== null) setShown(null);
    return null;
  }
  if (error && shown === null) setShown(error);
  return shown ?? error ?? null;
}
