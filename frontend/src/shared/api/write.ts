import { request, writeHeaders } from './client';

/** 생성 · 변경 요청용 멱등 키. 같은 의도를 다시 보낼 때는 같은 키를 써야 한다 */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

type WriteHeaders = { 'X-XSRF-TOKEN': string; 'Idempotency-Key': string };
/** openapi-fetch 호출 결과(client.GET · POST …가 돌려주는 모양) */
type Result<T> = { data?: T; error?: unknown; response: Response };

/**
 * 쓰기 요청 하나를 보낸다. CSRF 토큰 · Idempotency-Key 헤더를 만들어 run에 넘기고,
 * 429 · 409(CONFLICT)에 Retry-After가 오면 같은 키로 한 번 더 보낸다(request의 idempotent).
 * key를 넘기지 않으면 새 키를 만든다 — 사용자가 다시 누른 재시도는 같은 키를 넘겨야 한다.
 *
 *   await writeRequest((header, signal) => client.POST('/v1/…', { params: { header }, body, signal }))
 */
export function writeRequest<T>(
  run: (header: WriteHeaders, signal: AbortSignal) => Promise<Result<T>>,
  { key = newIdempotencyKey(), signal }: { key?: string; signal?: AbortSignal } = {},
): Promise<T> {
  const header = writeHeaders(key);
  return request<T>((s) => run(header, s), { signal, idempotent: true });
}
