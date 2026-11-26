import { safeNext } from './safeUrl';

const NEXT_KEY = 'autobridge.auth.next';

/** Google 로그인을 다녀온 뒤 열 화면을 적어 둔다(OAuth는 늘 /로 돌아온다) */
export function rememberNext(value: string | null) {
  const next = safeNext(value);
  try {
    if (next === '/') sessionStorage.removeItem(NEXT_KEY);
    else sessionStorage.setItem(NEXT_KEY, next);
  } catch {
    // 저장소를 못 쓰면 홈으로 간다
  }
}

/** 적어 둔 화면을 한 번만 꺼낸다. 없으면 null */
export function takeNext(): string | null {
  try {
    const next = sessionStorage.getItem(NEXT_KEY);
    sessionStorage.removeItem(NEXT_KEY);
    return next ? safeNext(next) : null;
  } catch {
    return null;
  }
}
