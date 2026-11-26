// 시험 측정(D1 · D2)과 운영(E2 진단 결과 · E3 제어 제안 · E4 결정 · E5 알림).
import { HttpResponse } from 'msw';
import type { Schema } from '@/types/api';
import type { OpHandler } from './context';
import { clock, copy } from './examples';
import { fail, store } from './store';

/** E4 제어 제안 결정(관리자 전용 — router가 먼저 막는다). 사람 승인 없이 실행(execute)은 늘 막는다 */
const decide: OpHandler = ({ params, body, url, send }) => {
  if (body.decision === 'execute')
    return fail(403, 'COMMAND_NOT_ALLOWED', '사람 승인 없이 실행할 수 없습니다.', url.pathname);
  const item = store.controls.items.find((c) => c.requestId === params.requestId);
  if (!item) return fail(404, 'NOT_FOUND', '제어 요청이 없습니다.', url.pathname);
  if (item.status !== 'pending')
    return fail(409, 'CONFLICT', '이미 처리한 요청입니다.', url.pathname);
  // 승인하면 backend가 허용 목록을 다시 검사하고 바로 명령을 내려보내 executing이 된다(계약 DecisionResult)
  const approved = body.decision === 'approve';
  item.status = approved ? 'executing' : 'rejected';
  item.decidedBy = 'usr_mock_admin';
  item.audit.push({
    ts: clock(),
    actor: item.decidedBy,
    action: approved ? 'approved' : 'rejected',
    detail: '요청을 처리했습니다.',
  });
  return send({ accepted: true, status: approved ? 'executing' : 'rejected' });
};

export const opsHandlers: Record<string, OpHandler> = {
  D1: ({ url, send }) =>
    send({
      ...copy<Schema<'TestSummary'>>('D1.res'),
      scope: url.searchParams.get('scope') ?? 'all',
    }),
  D2: ({ scenario, send }) =>
    send(scenario === 'empty' ? { runs: [], evalScores: [] } : copy('D2.res')),
  E2: ({ scenario, params, send }) =>
    scenario === 'empty'
      ? new HttpResponse(null, { status: 204 })
      : send({ ...copy<Schema<'Diagnosis'>>('E2.res'), deviceId: String(params.deviceId) }),
  E3: ({ scenario, send }) =>
    send(scenario === 'empty' ? { items: [], blocked: [] } : store.controls),
  E4: decide,
  E5: ({ scenario, send }) => send(scenario === 'empty' ? { items: [] } : copy('E5.res')),
};
