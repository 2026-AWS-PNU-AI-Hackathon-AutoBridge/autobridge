import { useCallback, useSyncExternalStore } from 'react';

/** 좁은 화면: 사이드바가 화면 밖으로 접히고 AI 대화창이 화면을 덮는다(AppLayout.module.css와 같은 기준) */
export const NARROW_SCREEN = '(max-width: 1023px)';

/** CSS 미디어 쿼리가 맞는지. matchMedia가 없는 환경(일부 시험)에서는 false */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== 'function') return () => {};
      const media = window.matchMedia(query);
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
    () => false,
  );
}
