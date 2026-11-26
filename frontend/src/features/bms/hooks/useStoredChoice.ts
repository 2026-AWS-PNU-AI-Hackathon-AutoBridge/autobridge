import { useCallback, useSyncExternalStore } from 'react';

// 브라우저별 화면 선택값(예: 3D · 2D 보기). localStorage가 막혀 있으면 메모리에만 둔다.
const memory = new Map<string, string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export function useStoredChoice<T extends string>(
  key: string,
  options: readonly T[],
  fallback: T,
): [T, (value: T) => void] {
  const read = (): T => {
    const fromMemory = memory.get(key);
    if (fromMemory && options.includes(fromMemory as T)) return fromMemory as T;
    try {
      const raw = window.localStorage.getItem(key);
      if (raw && options.includes(raw as T)) return raw as T;
    } catch {
      // 저장소 접근이 막힌 환경: 기본값 사용
    }
    return fallback;
  };

  const value = useSyncExternalStore(subscribe, read, () => fallback);

  const set = useCallback(
    (next: T) => {
      memory.set(key, next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // 저장 실패는 무시하고 메모리 값만 쓴다.
      }
      listeners.forEach((l) => l());
    },
    [key],
  );

  return [value, set];
}
