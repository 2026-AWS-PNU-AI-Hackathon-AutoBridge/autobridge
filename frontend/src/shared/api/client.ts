import createClient from 'openapi-fetch';
import type { paths } from '@/types/schema';
import { nonEmptyText } from '@/shared/lib/guards';
import { ApiError, isTransient } from './errors';

export { ApiError, describeApiError } from './errors';

/** 계약의 서버 주소(servers.url). 경로는 생성 타입 그대로 /v1/…로 쓴다 */
export const API_BASE = (import.meta.env.VITE_API_BASE || '/api').replace(/\/$/, '');
const TIMEOUT_MS = 15_000;

export function readCsrf(cookie = document.cookie) {
  return cookie
    .split('; ')
    .find((v) => v.startsWith('XSRF-TOKEN='))
    ?.slice(11);
}

/** 계약(openapi.public.json)으로 타입이 정해진 클라이언트. 호출은 request()로 감싼다 */
export const client = createClient<paths>({
  baseUrl: API_BASE,
  credentials: 'same-origin',
  fetch: (request) => globalThis.fetch(request),
});
client.use({
  onRequest({ request }) {
    request.headers.set('X-Request-Id', crypto.randomUUID());
    // 쓰기 요청의 CSRF 헤더는 writeHeaders()가 넣는다. 쿠키가 아직 없으면 빈 헤더를 보내지 않는다
    if (!request.headers.get('X-XSRF-TOKEN')) request.headers.delete('X-XSRF-TOKEN');
    return request;
  },
});

/** 쓰기 요청 헤더: CSRF 토큰(쿠키 XSRF-TOKEN)과, 넘기면 Idempotency-Key */
export function writeHeaders(): { 'X-XSRF-TOKEN': string };
export function writeHeaders(key: string): { 'X-XSRF-TOKEN': string; 'Idempotency-Key': string };
export function writeHeaders(key?: string) {
  const token = readCsrf();
  const csrf = { 'X-XSRF-TOKEN': token ? decodeURIComponent(token) : '' };
  return key === undefined ? csrf : { ...csrf, 'Idempotency-Key': key };
}

type Result<T> = { data?: T; error?: unknown; response: Response };
type Problem = { title?: unknown; detail?: unknown; code?: unknown; requestId?: unknown };

/** 실패한 응답을 ApiError로 바꾼다. 401이면 로그인 화면으로 보내는 신호를 낸다 */
export function toApiError(response: Response, body: unknown): ApiError {
  if (response.status === 401) window.dispatchEvent(new Event('autobridge:unauthorized'));
  const problem =
    response.headers.get('Content-Type')?.includes('application/problem+json') &&
    typeof body === 'object' &&
    body !== null
      ? (body as Problem)
      : null;
  const error = new ApiError({
    kind: 'http',
    status: response.status,
    code: nonEmptyText(problem?.code),
    title: nonEmptyText(problem?.title),
    detail: nonEmptyText(problem?.detail) ?? `${response.status} ${response.url}`,
    requestId: nonEmptyText(problem?.requestId) ?? response.headers.get('X-Request-Id'),
  });
  // 실패 응답은 화면이 처리한다(401 → 로그인, C2 404 → 측정 전 등). 오류가 아니라 개발 참고용 기록으로만 남긴다
  if (import.meta.env.DEV) console.debug('[api]', response.status, response.url, problem ?? body);
  return error;
}

type Options = {
  /** 호출한 쪽의 취소 신호 */
  signal?: AbortSignal;
  timeoutMs?: number;
  /**
   * 멱등 키를 붙인 쓰기 요청이면 true. 429 · 409(CONFLICT)에 Retry-After(10초 이하)가 오면
   * 같은 키로 한 번 더 보낸다.
   */
  idempotent?: boolean;
};

/**
 * 계약 호출을 실행하고 성공 본문을 돌려준다. 실패는 모두 ApiError(시간 초과 · 네트워크 · HTTP)로 바꾸고,
 * 호출한 쪽이 취소하면 AbortError를 그대로 던진다.
 *
 *   await request((signal) => client.GET('/v1/jobs/{jobId}', { params: { path: { jobId } }, signal }))
 */
export async function request<T>(
  run: (signal: AbortSignal) => Promise<Result<T>>,
  options: Options = {},
): Promise<T> {
  return (await requestWithStatus(run, options)).data;
}

/** request와 같고, 성공 응답의 HTTP 상태도 함께 돌려준다(예: 200과 204를 가릴 때) */
export async function requestWithStatus<T>(
  run: (signal: AbortSignal) => Promise<Result<T>>,
  { signal, timeoutMs = TIMEOUT_MS, idempotent = false }: Options = {},
): Promise<{ status: number; data: T }> {
  const once = async () => {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await run(controller.signal);
    } catch (error) {
      if (timedOut) throw new ApiError({ kind: 'timeout', detail: String(error) });
      if (signal?.aborted) throw error;
      // 성공 상태인데 본문이 JSON이 아니다(예: 경로를 못 찾아 index.html이 온 경우)
      if (error instanceof SyntaxError)
        throw new ApiError({ kind: 'format', detail: String(error) });
      throw new ApiError({ kind: 'network', detail: String(error) });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  };
  let result = await once();
  if (idempotent && shouldRetry(result)) {
    await new Promise((resolve) => setTimeout(resolve, retryAfter(result) * 1000));
    result = await once();
  }
  if (!result.response.ok) throw toApiError(result.response, result.error);
  return { status: result.response.status, data: result.data as T };
}

function retryAfter(result: Result<unknown>) {
  return Number(result.response.headers.get('Retry-After'));
}
function shouldRetry(result: Result<unknown>) {
  const { status, headers } = result.response;
  const code = (result.error as Problem | undefined)?.code;
  const wait = retryAfter(result);
  return (
    (status === 429 || (status === 409 && code === 'CONFLICT')) &&
    headers.has('Retry-After') &&
    wait >= 0 &&
    wait <= 10
  );
}

export const queryKeys = {
  me: ['me'] as const,
  submittedInput: (id: string) => ['submitted-input', id] as const,
  job: (id: string, points = false) =>
    points ? (['job', id, 'points'] as const) : (['job', id] as const),
  jobs: (filter = 'all') => ['jobs', filter] as const,
  /** site 없이 부르면 모든 현장 목록이자, 무효화할 때는 모든 설비 목록 조회의 앞부분이다 */
  devices: (site?: string) => (site ? (['devices', site] as const) : (['devices'] as const)),
  evidence: (job: string, point: string) => ['evidence', job, point] as const,
  artifacts: (job: string) => ['artifacts', job] as const,
  reading: (id: string) => ['reading', id] as const,
  history: (id: string, metric: string, range: string) => ['history', id, metric, range] as const,
  diagnosis: (deviceId: string) => ['diagnosis', deviceId] as const,
  twin: (deviceId: string) => ['twin', deviceId] as const,
  trace: (jobId: string) => ['job', jobId, 'trace'] as const,
  controlRequests: () => ['control-requests'] as const,
  notifications: () => ['notifications'] as const,
  testSummary: (scope = 'all') => ['tests', 'summary', scope] as const,
  regression: () => ['tests', 'regression'] as const,
  latestRepairTrace: () => ['jobs', 'latest-repair-trace'] as const,
  registry: () => ['registry'] as const,
  profile: (id: string | undefined) => ['registry', id] as const,
  profileVersion: (id: string | undefined, version: number | undefined) =>
    ['registry', id, 'version', version] as const,
  interpret: (doc: string, text: string) => ['interpret', doc, text] as const,
};

/** 조회는 일시 오류(네트워크 · 시간 초과 · 5xx)만 두 번까지 다시 시도한다 */
export function retryQuery(count: number, error: Error) {
  return count < 2 && isTransient(error);
}
