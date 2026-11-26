import { useQueries } from '@tanstack/react-query';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { queryKeys } from '@/shared/api/client';
import { describeApiError, isPermanentError } from '@/shared/api/errors';
import { isActiveJob } from '@/shared/lib/status';
import { getJob } from '../api/bms';
import { finishDiagnosis } from '../diagnosis/diagnosis-service';
import { diagnosisStore } from '../diagnosis/diagnosis-store';
import type { DiagnosisJob } from '../diagnosis/diagnosis-types';
import { jobStateFromApi } from '../model/jobs';

/** 계약 A5 조회 주기 */
const POLL_MS = 2_000;

/** 진단 작업 하나를 끝낸다(E2 결과 또는 실패 이유). 끝나지 않았으면 아무것도 하지 않는다 */
async function settle(
  job: DiagnosisJob,
  result: { data?: Parameters<typeof jobStateFromApi>[0]; error: unknown },
): Promise<DiagnosisJob | null> {
  // 일시 오류(네트워크 · 시간 초과 · 408 · 429 · 5xx)는 다음 주기에 다시 확인한다.
  // 형식 오류나 재시도로 풀리지 않는 4xx면 더 기다리지 않고 실패로 끝내 이유를 보인다.
  if (result.error && isPermanentError(result.error))
    return {
      ...job,
      status: 'FAILED',
      completedAt: Date.now(),
      error: describeApiError(result.error),
    };
  if (!result.data) return null;
  try {
    const state = jobStateFromApi(result.data, job.jobId, '진단 작업(A5)');
    if (isActiveJob(state.status)) return null;
    return await finishDiagnosis(job, state);
  } catch (error) {
    if (!isPermanentError(error)) return null;
    return { ...job, status: 'FAILED', completedAt: Date.now(), error: describeApiError(error) };
  }
}

/**
 * 진행 중인 진단 작업을 작업 조회(A5)로 2초마다 확인한다. 대시보드 전체에서 한 번만 돌려,
 * 진단 · 제안 탭을 떠나 있어도 완료가 반영되게 한다. 진단이 제어 제안을 만들었으면 onProposalsChanged를 부른다.
 */
export function useDiagnosisPolling(onProposalsChanged: () => void) {
  const store = useSyncExternalStore(
    diagnosisStore.subscribe,
    diagnosisStore.getState,
    diagnosisStore.getState,
  );
  const running = [...store.jobs.values()].filter((j) => j.status === 'RUNNING');
  const results = useQueries({
    queries: running.map((job) => ({
      queryKey: queryKeys.job(job.jobId),
      queryFn: ({ signal }: { signal: AbortSignal }) => getJob(job.jobId, signal),
      refetchInterval: POLL_MS,
    })),
  });
  const callback = useRef(onProposalsChanged);
  useEffect(() => {
    callback.current = onProposalsChanged;
  });
  const settling = useRef(new Set<string>());

  // 새 응답 · 오류가 올 때(ticks가 바뀔 때)만 끝났는지 본다
  const latest = useRef({ running, results });
  useEffect(() => {
    latest.current = { running, results };
  });
  const ticks = results.map((r) => `${r.dataUpdatedAt}:${r.errorUpdatedAt}`).join(',');
  useEffect(() => {
    const { running: jobs, results: rs } = latest.current;
    jobs.forEach((job, i) => {
      const r = rs[i];
      if (!r || settling.current.has(job.jobId)) return;
      settling.current.add(job.jobId);
      void settle(job, r)
        .then((next) => {
          if (!next) return;
          diagnosisStore.upsertJob(next);
          if (Object.keys(next.proposals).length > 0) callback.current();
        })
        .finally(() => settling.current.delete(job.jobId));
    });
  }, [ticks]);
}
