import { useEffect, useState } from 'react';

/**
 * intervalMs마다 바뀌는 현재 시각(epoch ms). 렌더 중에 Date.now()를 부르지 않으려고 쓴다.
 * 첫 값은 0이고 마운트 직후 실제 시각으로 바뀐다. 이 값을 쓰는 작은 컴포넌트에서만 불러 다시 그리는 범위를 줄인다.
 */
export function useNow(intervalMs = 1_000): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, intervalMs);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
}
