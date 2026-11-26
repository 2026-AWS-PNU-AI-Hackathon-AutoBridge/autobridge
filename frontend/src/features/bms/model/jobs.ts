// 작업 계약 응답 → 화면 모델: A7 작업 목록 · A6 수리 기록 · A5 고장 주입 시험 · 진단 작업 상태.

import { JOB_STATUSES, isActiveJob, type JobStatus } from '@/shared/lib/status';
import type { Schema } from '@/types/api';
import type { AgentJob, AgentSpan, AgentTrace } from '../agent/agent-types';
import type { FaultJob } from '../simulation/sim-types';
import { formatError, known } from './check';

type JobListItem = Schema<'JobList'>['items'][number];

/** A7 작업 한 줄. 요청 글은 A7에 없어 설비 이름(없으면 작업 종류)을 쓴다 */
function agentJobFromApi(item: JobListItem, index = 0): AgentJob {
  const what = `작업 목록(A7) ${index + 1}번째 항목`;
  return {
    id: item.jobId,
    status: known(JOB_STATUSES, item.status, `${what} status`),
    request: item.deviceName ?? item.type,
    createdAt: item.createdAt ?? null,
    updatedAt: item.updatedAt,
    stage: item.stage ?? null,
    tokens: item.tokens ?? null,
    costUsd: item.costUsd ?? null,
  };
}

export function agentJobsFromApi(list: Schema<'JobList'>): AgentJob[] {
  return list.items.map(agentJobFromApi);
}

/** 계약 A6 spans[].result: pass = 성공, fail = 실패, null = 판정 없음 */
const SPAN_RESULT: Record<string, AgentSpan['status']> = { pass: 'ok', fail: 'error' };

/** A6 수리 기록. 시도마다 단계(spans)를 이어 붙이고 시도 번호를 단계에 남긴다 */
export function traceFromApi(trace: Schema<'Trace'>): AgentTrace {
  const spans = trace.attempts.flatMap((a) =>
    a.spans.map((s, j): AgentSpan => {
      const status = s.result === null ? 'none' : SPAN_RESULT[s.result];
      if (!status)
        throw formatError(
          `수리 기록(A6) ${a.attempt}번째 시도 ${j + 1}번째 단계의 result 값을 알 수 없습니다.`,
        );
      return {
        name: s.tool,
        status,
        durationMs: s.durMs,
        startMs: s.startMs,
        attempt: a.attempt,
        tokens: s.tokens,
        detail: s.summary,
      };
    }),
  );
  return { jobId: trace.jobId, attempts: trace.attempts.length, spans, traceUrl: trace.traceUrl };
}

/** 수리가 일어날 수 있는 작업 종류(A7 type). chat(대화)은 수리가 없다 */
const REPAIR_TYPES: ReadonlySet<string> = new Set(['integration', 'fault_test']);

/** A7 목록에서 수리 기록이 있을 만한 작업을 최근 순으로 고른다. 수리 중 · 사람 확인 필요가 먼저다 */
export function repairCandidates(jobs: readonly JobListItem[], max = 8): JobListItem[] {
  const rank = (j: JobListItem) => (j.status === 'repairing' || j.status === 'needs_human' ? 0 : 1);
  return jobs
    .filter((j) => REPAIR_TYPES.has(j.type) && j.status !== 'queued')
    .sort((a, b) => rank(a) - rank(b) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, max);
}

/**
 * A5로 본 고장 주입 시험(fault_test) 진행 → 화면 작업. 끝 상태가 될 때까지 RUNNING이다.
 * 독립 시험이 고장을 잡으면 Agent 수리로 넘어간다(repair.attempt > 0) = 검출.
 * - done: 수리를 거쳤으면 검출, 수리 없이 시험을 통과했으면 미검출
 * - needs_human: 수리 3번 실패 = 검출(수리는 실패)
 * - failed 등: 작업 오류라 검출 여부를 알 수 없음 = 확인 불가
 */
export function faultJobFromApi(raw: Schema<'Job'>, job: FaultJob, label: string): FaultJob {
  const what = '고장 주입 시험 작업(A5)';
  if (raw.jobId !== job.jobId)
    throw formatError(`${what}의 jobId가 접수한 작업 ${job.jobId}와 다릅니다.`);
  if (raw.type !== 'fault_test') throw formatError(`${what}의 type이 fault_test가 아닙니다.`);
  const status = known(JOB_STATUSES, raw.status, `${what} status`);
  if (isActiveJob(status)) return job;
  const at = Date.parse(raw.updatedAt);
  const end = { ...job, finishedAt: Number.isFinite(at) ? at : Date.now() };
  const attempt = raw.repair.attempt;
  const detected = `독립 시험이 ${label} 오류를 검출했습니다 (시험 불합격 = 검출 성공)`;
  if (status === 'done' && attempt > 0)
    return { ...end, status: 'DETECTED', resultText: `${detected}. Agent 수리 뒤 통과했습니다.` };
  if (status === 'done')
    return {
      ...end,
      status: 'MISSED',
      resultText: `독립 시험이 ${label} 오류를 잡지 못했습니다 (시험 통과).`,
    };
  if (status === 'needs_human' && attempt > 0)
    return {
      ...end,
      status: 'DETECTED',
      resultText: `${detected}. 수리는 사람 확인이 필요합니다.`,
    };
  return {
    ...end,
    status: 'UNKNOWN',
    resultText: `시험 작업이 결과 없이 끝나 검출 여부를 확인할 수 없습니다 (상태 ${status}).`,
  };
}

/** A5 작업 한 개의 진행 상태(상태 · 끝난 시각 · 오류 문장). 진단(E6) 작업을 기다릴 때 쓴다 */
export function jobStateFromApi(
  raw: Schema<'Job'>,
  jobId: string,
  what = '작업(A5)',
): { status: JobStatus; updatedAt: string; error: string | null } {
  if (raw.jobId !== jobId) throw formatError(`${what}의 jobId가 요청한 작업 ${jobId}와 다릅니다.`);
  const error = raw.error;
  const message = error ? error.message || error.code || '작업 오류' : null;
  return {
    status: known(JOB_STATUSES, raw.status, `${what} status`),
    updatedAt: raw.updatedAt,
    error: message,
  };
}
