/** 호출한 쪽이 요청을 취소해서 난 오류인지(화면에 알리지 않는다) */
export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}
