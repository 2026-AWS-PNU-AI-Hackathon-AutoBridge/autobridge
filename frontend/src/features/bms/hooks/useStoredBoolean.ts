import { useCallback, useSyncExternalStore } from 'react';

// 브라우저별 화면 설정(예: 자동 갱신 켜기/끄기). localStorage가 막혀 있으면 메모리에만 둔다.
const memory = new Map<string, boolean>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function read(key: string, fallback: boolean): boolean {
  if (memory.has(key)) return memory.get(key) as boolean;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch {
    // 저장소 접근이 막힌 환경: 기본값 사용
  }
  return fallback;
}

export function useStoredBoolean(
  key: string,
  fallback: boolean,
): [boolean, (value: boolean) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => read(key, fallback),
    () => fallback,
  );

  const set = useCallback(
    (next: boolean) => {
      memory.set(key, next);
      try {
        window.localStorage.setItem(key, next ? '1' : '0');
      } catch {
        // 저장 실패는 무시하고 메모리 값만 쓴다.
      }
      listeners.forEach((l) => l());
    },
    [key],
  );

  return [value, set];
}
