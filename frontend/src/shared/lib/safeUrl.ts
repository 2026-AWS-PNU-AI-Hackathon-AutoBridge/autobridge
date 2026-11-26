/** 서버가 준 링크 주소 중 http(s)만 허용한다(javascript: · data: 등은 그리지 않는다) */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.origin);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** 로그인 뒤 돌아갈 주소. 같은 사이트의 경로만 받고, 아니면 홈(/)으로 둔다 */
export function safeNext(value: string | null) {
  return value?.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : '/';
}
