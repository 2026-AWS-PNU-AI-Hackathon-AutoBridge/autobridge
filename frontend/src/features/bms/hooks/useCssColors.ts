import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * 색 토큰(--bms-*)을 WebGL 장면에서 쓰려고 읽어 온다. 토큰은 화면이 떠 있는 동안 바뀌지 않으므로
 * 마운트할 때 한 번만 getComputedStyle을 부른다(렌더마다 스타일 계산을 강제하지 않는다).
 */
export function useCssColors<K extends string>(
  ref: RefObject<HTMLElement | null>,
  names: readonly K[],
  fallback: Record<K, string>,
): Record<K, string> {
  const [colors, setColors] = useState(fallback);
  const defaults = useRef(fallback);
  const key = names.join(',');
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const style = getComputedStyle(el);
    const next = { ...defaults.current };
    for (const name of key.split(',') as K[]) {
      const value = style.getPropertyValue(`--${name}`).trim();
      if (value) next[name] = value;
    }
    setColors(next);
  }, [ref, key]);
  return colors;
}
