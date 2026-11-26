// 계약(openapi.public.json)의 경로마다 MSW 핸들러를 만들고, 공통 규칙을 먼저 적용한 뒤 리소스별 처리로 넘긴다.
//   시나리오(slow · error · empty) → 로그인(G1 · G2) → 401 → 503 → 관리자 전용(B3 · E4 · F4) → 멱등 키 → 작업 404
import { delay, http, HttpResponse } from 'msw';
import contract from '@contracts/openapi.public.json';
import type { Me } from '@/types/api';
import type { Ctx, OpHandler } from './context';
import { deviceHandlers } from './devices';
import { copy } from './examples';
import { jobHandlers } from './jobs';
import { opsHandlers } from './ops';
import { registryHandlers } from './registry';
import { reviewHandlers } from './review';
import { fail, param, persist, store, type Role } from './store';

/** 계약의 모든 (경로, 메서드, 연산) */
export const operations = Object.entries(contract.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({
    path,
    method,
    operation: operation as { operationId: string },
  })),
);

const byOp: Record<string, OpHandler> = {
  ...jobHandlers,
  ...reviewHandlers,
  ...deviceHandlers,
  ...opsHandlers,
  ...registryHandlers,
};
/** 관리자만 부를 수 있는 연산(계약 G1 role 설명) */
const ADMIN_ONLY = ['B3', 'E4', 'F4'];
/** 경로의 jobId로 작업을 찾아야 하는 연산 */
const NEEDS_JOB = ['A5', 'A6', 'B1', 'B2', 'B3', 'B4'];
const ROLES: Role[] = ['admin', 'member', 'none'];
const methods = { get: http.get, post: http.post, put: http.put };

/** G1 로그인한 사용자 · G2 로그아웃 */
function auth(op: string, path: string) {
  if (op === 'G1') {
    if (store.role === 'none') return fail(401, 'UNAUTHENTICATED', '로그인이 필요합니다.', path);
    return HttpResponse.json({ ...copy<Me>('G1.res'), role: store.role });
  }
  store.role = 'none';
  persist();
  return new HttpResponse(null, { status: 204 });
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (request.method === 'GET') return {};
  return (await request
    .clone()
    .json()
    .catch(() => ({}))) as Record<string, unknown>;
}

/** 같은 멱등 키 · 같은 본문이면 기억한 응답을, 다른 본문이면 409를 준다. 없으면 null */
function replay(key: string | null, signature: string, body: unknown, path: string) {
  const old = key ? store.keys[signature] : undefined;
  if (!old) return null;
  return old.body === JSON.stringify(body)
    ? HttpResponse.json(old.data as never, { status: old.status })
    : fail(409, 'IDEMPOTENCY_CONFLICT', '같은 키에 다른 입력을 보냈습니다.', path);
}

export const opHandlers = operations.map(({ path, method, operation }) =>
  methods[method as keyof typeof methods](
    // 계약 경로는 서버 '/api' 아래 '/v1/…'
    '*/api' + path.replace(/\{([^}]+)\}/g, ':$1'),
    async ({ request, params }) => {
      const url = new URL(request.url);
      const op = operation.operationId.split('_')[0];
      const scenario = request.headers.get('X-Mock-Scenario') ?? param('scenario', 'ok');
      if (scenario === 'slow') await delay(1800);
      const roleParam = param('auth');
      if (ROLES.includes(roleParam as Role)) store.role = roleParam as Role;
      if (op === 'G1' || op === 'G2') return auth(op, url.pathname);
      if (store.role === 'none')
        return fail(401, 'UNAUTHENTICATED', '로그인이 필요합니다.', url.pathname);
      if (scenario === 'error')
        return fail(
          503,
          'UPSTREAM_AI_FAILED',
          '요청을 처리하지 못했습니다. 다시 시도해 주세요.',
          url.pathname,
        );
      if (ADMIN_ONLY.includes(op) && store.role !== 'admin')
        return fail(403, 'FORBIDDEN', '관리자만 승인하거나 등록할 수 있습니다.', url.pathname);
      const body = await readBody(request);
      const key = request.headers.get('Idempotency-Key');
      const signature = request.method + url.pathname + ':' + key;
      const replayed = replay(key, signature, body, url.pathname);
      if (replayed) return replayed;
      const send = (data: unknown, status = 200) => {
        if (key) store.keys[signature] = { body: JSON.stringify(body), data, status };
        persist();
        return HttpResponse.json(data as never, { status });
      };
      const rec = store.jobs[String(params.jobId)];
      if (NEEDS_JOB.includes(op) && !rec)
        return fail(404, 'NOT_FOUND', '작업을 찾을 수 없습니다.', url.pathname);
      const handle = byOp[op];
      if (!handle) return fail(500, 'INTERNAL', '요청을 처리할 수 없습니다.', url.pathname);
      const ctx: Ctx = { op, request, params, url, body, scenario, rec, send };
      return handle(ctx);
    },
  ),
);
