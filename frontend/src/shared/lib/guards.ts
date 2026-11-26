/** 계약 밖 값(응답의 자유 칸 · 저장소 값)을 읽을 때 쓰는 작은 검사 함수 */

export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 빈 글이 아닌 문자열이면 그 값, 아니면 null */
export function nonEmptyText(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/** 유한한 숫자면 그 값, 아니면 null */
export function finiteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** 배열이면 그대로, 아니면 빈 배열 */
export function arrayOrEmpty(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
