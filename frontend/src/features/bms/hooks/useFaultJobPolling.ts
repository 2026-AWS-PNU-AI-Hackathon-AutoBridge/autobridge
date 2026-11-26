import { useQueries } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { queryKeys } from '@/shared/api/client';
import { describeApiError, isPermanentError } from '@/shared/api/errors';
import { getJob } from '../api/bms';
import { faultJobFromApi } from '../model/jobs';
import { simStore } from '../simulation/sim-store';
import { FAULT_LABEL, type FaultJob } from '../simulation/sim-types';
import { useSimulation } from './useSimulation';

/** 계약 A5 조회 주기 */
const JOB_POLL_MS = 2_000;
/** 고장 주입 시험 결과를 기다리는 최대 시간. 넘기면 "확인 불가"로 끝낸다 */
export const FAULT_WATCH_MAX_MS = 10 * 60_000;

/** A5 응답 · 오류 · 대기 시간으로 시험 작업의 다음 상태를 정한다. 아직 진행 중이면 null */
export function nextFaultJob(
  job: FaultJob,
  result: { data?: Parameters<typeof faultJobFromApi>[0]; error: unknown },
  now: number,
  maxMs = FAULT_WATCH_MAX_MS,
): FaultJob | null {
  if (now - job.startedAt > maxMs)
    return {
      ...job,
      status: 'UNKNOWN',
      finishedAt: now,
      resultText: '제한 시간 안에 결과를 받지 못했습니다.',
    };
  // 일시 오류(네트워크 · 시간 초과 · 408 · 429 · 5xx)는 다음 주기에 다시 본다
  if (result.error && isPermanentError(result.error))
    return {
      ...job,
      status: 'UNKNOWN',
      finishedAt: now,
      resultText: describeApiError(result.error),
    };
  if (!result.data) return null;
  try {
    const next = faultJobFromApi(result.data, job, FAULT_LABEL[job.type].name);
    return next.status === 'RUNNING' ? null : next;
  } catch (error) {
    return { ...job, status: 'UNKNOWN', finishedAt: now, resultText: describeApiError(error) };
  }
}

/**
 * 진행 중인 고장 주입 시험(C5)의 결과를 A5로 2초마다 확인한다. 대시보드 전체에서 한 번만 돌린다.
 * 끝나면 시연 기록(simStore)에 결과를 남긴다. 탭이 숨겨진 동안에는 React Query가 조회를 쉰다.
 */
export function useFaultJobPolling(): void {
  const sim = useSimulation();
  const running = sim.jobs.filter((j) => j.status === 'RUNNING');
  const results = useQueries({
    queries: running.map((job) => ({
      queryKey: queryKeys.job(job.jobId),
      queryFn: ({ signal }: { signal: AbortSignal }) => getJob(job.jobId, signal),
      refetchInterval: JOB_POLL_MS,
    })),
  });
  // 새 응답 · 오류가 올 때(ticks가 바뀔 때)만 끝났는지 본다
  const latest = useRef({ running, results });
  useEffect(() => {
    latest.current = { running, results };
  });
  const ticks = results.map((r) => `${r.dataUpdatedAt}:${r.errorUpdatedAt}`).join(',');
  useEffect(() => {
    const now = Date.now();
    const { running: jobs, results: rs } = latest.current;
    jobs.forEach((job, i) => {
      const r = rs[i];
      if (!r) return;
      const next = nextFaultJob(job, r, now);
      if (next) simStore.finishFault(next);
    });
  }, [ticks]);
}
