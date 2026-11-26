// BMS 화면의 서버 상태는 모두 React Query로 읽는다. 연동 화면과 같은 쿼리 키(queryKeys)를 써서
// 한쪽에서 무효화하면(예: B3 승인 뒤 설비 목록) 다른 쪽 화면에도 바로 반영된다.
// 주기 조회는 refetchInterval로 하고, 탭이 숨겨지면 React Query가 멈춘다.

import {
  queryOptions,
  useQueries,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useCallback } from 'react';
import { ApiError } from '@/shared/api/errors';
import { queryKeys } from '@/shared/api/client';
import { devicesQuery, readingQuery } from '@/shared/api/queries';
import type { Schema } from '@/types/api';
import type { HistoryPoint, ReadingSample } from '../dashboard-types';
import {
  devicesFromApi,
  emptyReading,
  historyFromApi,
  readingFromApi,
  samplesFromHistory,
} from '../model/devices';
import { agentJobsFromApi, repairCandidates, traceFromApi } from '../model/jobs';
import { notificationsFromApi, regressionFromApi, testSummaryFromApi } from '../model/tests';
import { twinFromApi } from '../model/twin';
import { parseTestAnalysis } from '../testing/test-analysis';
import type { MeterReading } from '../types';
import type { Notification } from '../notifications/notifications';
import {
  getControlRequests,
  getDeviceHistory,
  getJobTrace,
  getJobs,
  getNotifications,
  getRegressionRuns,
  getTestSummary,
  getTwin,
  type HistoryMetric,
  type HistoryRange,
} from './bms';

/* ---------- C1 · C2 · C3 ---------- */

/** C1 모든 현장의 설비 목록 → 화면 모델 */
export function useBmsDevices(refetchInterval: number | false) {
  return useQuery({ ...devicesQuery(), select: devicesFromApi, refetchInterval });
}

/** C2 응답(404 = null) → 화면 판독값 */
function toMeterReading(data: Schema<'Reading'> | null): MeterReading {
  return data ? readingFromApi(data) : emptyReading();
}

export type ReadingsResult = {
  /** 받은 판독값(설비 id → 값). 아직 한 번도 받지 못한 설비는 없다 */
  readings: ReadonlyMap<string, MeterReading>;
  /** 모든 설비의 값을 한 번 이상 받았는지 */
  complete: boolean;
  /** 첫 값을 받기 전에 실패한 설비의 오류(있으면 화면이 오류로 보인다) */
  firstError: Error | null;
  /** 마지막 오류(이미 값이 있는 설비 포함). 연결 상태 표시용 */
  lastError: Error | null;
  lastErrorAt: number;
  fetching: boolean;
  /** 가장 최근에 값을 받은 시각(epoch ms, 없으면 0) */
  updatedAt: number;
  refetch: () => Promise<unknown>;
};

function combineReadings(
  ids: readonly string[],
  results: UseQueryResult<MeterReading, Error>[],
): ReadingsResult {
  const readings = new Map<string, MeterReading>();
  let firstError: Error | null = null;
  let lastError: Error | null = null;
  let lastErrorAt = 0;
  let updatedAt = 0;
  results.forEach((r, i) => {
    if (r.data) readings.set(ids[i]!, r.data);
    else if (r.error && !firstError) firstError = r.error;
    if (r.error && r.errorUpdatedAt >= lastErrorAt) {
      lastError = r.error;
      lastErrorAt = r.errorUpdatedAt;
    }
    updatedAt = Math.max(updatedAt, r.dataUpdatedAt);
  });
  return {
    readings,
    complete: readings.size === ids.length,
    firstError,
    lastError,
    lastErrorAt,
    fetching: results.some((r) => r.isFetching),
    updatedAt,
    refetch: () => Promise.all(results.map((r) => r.refetch())),
  };
}

/**
 * 여러 설비의 C2 최신 값. 설비마다 queryKeys.reading(id) 하나씩이라 건물 · 층 · 설비 상세가 같은 캐시를 나눠 쓴다.
 * refetchInterval이 false면 주기 조회를 멈춘다(자동 갱신 끄기).
 */
export function useDeviceReadings(
  ids: readonly string[],
  refetchInterval: number | false,
  enabled = true,
): ReadingsResult {
  const key = ids.join(',');
  // combine이 같은 함수면 React Query가 결과를 기억해 둔다(응답이 바뀔 때만 새 값)
  const combine = useCallback(
    (results: UseQueryResult<MeterReading, Error>[]) =>
      combineReadings(key ? key.split(',') : [], results),
    [key],
  );
  return useQueries({
    queries: ids.map((id) => ({
      ...readingQuery(id),
      select: toMeterReading,
      refetchInterval,
      enabled,
    })),
    combine,
  });
}

/** C3 기록 한 항목 */
function historyQuery(deviceId: string, metric: HistoryMetric, range: HistoryRange) {
  return queryOptions({
    queryKey: queryKeys.history(deviceId, metric, range),
    queryFn: ({ signal }) => getDeviceHistory(deviceId, metric, range, signal),
    select: historyFromApi,
  });
}

/** C3 기록(그래프). refetchInterval을 주면 그 주기로 다시 받는다 */
export function useDeviceHistory(
  deviceId: string | null,
  metric: HistoryMetric,
  range: HistoryRange,
  refetchInterval: number | false = false,
) {
  return useQuery({
    ...historyQuery(deviceId ?? '', metric, range),
    enabled: !!deviceId,
    refetchInterval,
  });
}

const SEED_METRICS = ['volt', 'curr', 'power_kw', 'energy_kwh'] as const;

function combineSamples(results: { data?: { points: HistoryPoint[] } }[]): ReadingSample[] | null {
  const [volt, curr, power, energy] = results.map((r) => r.data?.points);
  if (!volt || !curr || !power || !energy) return null;
  return samplesFromHistory({ volt, curr, power, energy });
}

/**
 * 설비 상세 그래프를 처음 채울 최근 기록(C3 30m, 서버가 10초 평균): 전압 · 전류 · 전력 · 누적 전력량을
 * 시각별로 합친다. 넷 중 하나라도 못 받으면 null(그래프는 연 뒤 받은 C2 값만 보인다).
 */
export function useRecentSamples(deviceId: string | null): ReadingSample[] | null {
  return useQueries({
    queries: SEED_METRICS.map((metric) => ({
      ...historyQuery(deviceId ?? '', metric, '30m'),
      enabled: !!deviceId,
      staleTime: Infinity,
      retry: false,
    })),
    combine: combineSamples,
  });
}

/** C7 가상 미터 목표 전압. 가상 미터가 아니면(409) null */
export function useTwinTarget(deviceId: string | null, refetchInterval: number | false) {
  return useQuery({
    queryKey: queryKeys.twin(deviceId ?? ''),
    queryFn: async ({ signal }) => {
      try {
        return twinFromApi(await getTwin(deviceId ?? '', signal), '가상 미터 상태(C7)').desiredVolt;
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) return null;
        throw error;
      }
    },
    enabled: !!deviceId,
    refetchInterval,
    retry: false,
  });
}

/* ---------- E3 · E5 ---------- */

/** E3 제어 제안 목록(계약 모양). 화면 모델(model/control)은 useControlRequests가 select로 만든다 */
export function controlRequestsQuery() {
  return queryOptions({
    queryKey: queryKeys.controlRequests(),
    queryFn: ({ signal }) => getControlRequests(signal),
  });
}

/** 받아 둔 알림 최대 개수 */
const NOTIFICATION_MAX = 50;

/**
 * E5 알림. 지난번에 받은 가장 늦은 시각을 since로 보내 새 알림만 받고, 캐시에 쌓아 둔다(최근 50개).
 * 알림을 못 받아도 화면은 그대로 둔다(다음 주기에 다시 시도).
 */
export function useNotificationFeed(
  refetchInterval: number | false = 10_000,
): readonly Notification[] {
  const client = useQueryClient();
  const key = queryKeys.notifications();
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const prev = client.getQueryData<Notification[]>(key) ?? [];
      const since = prev.reduce<string | undefined>(
        (m, n) => (!m || n.at > m ? n.at : m),
        undefined,
      );
      const fresh = notificationsFromApi(await getNotifications(since, signal));
      const seen = new Set(prev.map((n) => n.id));
      return [...fresh.filter((n) => !seen.has(n.id)), ...prev]
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, NOTIFICATION_MAX);
    },
    refetchInterval,
    retry: false,
  });
  return query.data ?? EMPTY;
}
const EMPTY: readonly Notification[] = [];

/* ---------- A7 · A6 ---------- */

/** A7 모든 종류의 작업 목록(Agent 기록) */
export function useAgentJobs() {
  return useQuery({
    queryKey: queryKeys.jobs('agent'),
    queryFn: ({ signal }) => getJobs({}, signal),
    select: agentJobsFromApi,
  });
}

/** A6 작업 단계 기록 */
export function useJobTrace(jobId: string) {
  return useQuery({
    queryKey: queryKeys.trace(jobId),
    queryFn: ({ signal }) => getJobTrace(jobId, signal),
    select: traceFromApi,
  });
}

/**
 * 최근 Agent 수리 기록 하나(시험 대시보드 ④). A7에서 수리가 있을 만한 작업(연동 · 고장 주입 시험)을
 * 최근 순으로 골라 A6를 차례로 보고, 단계가 있는 첫 기록을 돌려준다. 없으면 null.
 */
export function latestRepairTraceQuery() {
  return queryOptions({
    queryKey: queryKeys.latestRepairTrace(),
    queryFn: async ({ signal }) => {
      const jobs = await getJobs({ limit: 50 }, signal);
      for (const job of repairCandidates(jobs.items)) {
        let trace: Schema<'Trace'>;
        try {
          trace = await getJobTrace(job.jobId, signal);
        } catch (error) {
          // 기록이 없는 작업(404)은 건너뛴다. 그 밖의 오류는 화면에 알린다
          if (error instanceof ApiError && error.status === 404) continue;
          throw error;
        }
        const view = traceFromApi(trace);
        if (view.attempts > 0 && view.spans.length > 0) return view;
      }
      return null;
    },
  });
}

export function useLatestRepairTrace() {
  return useQuery(latestRepairTraceQuery());
}

/* ---------- D1 · D2 ---------- */

/** D1 시험 측정 요약(계약 모양). 숫자 요약과 대시보드 분석 칸이 같은 응답을 나눠 쓴다 */
function testSummaryQuery(scope?: string) {
  return queryOptions({
    queryKey: queryKeys.testSummary(scope),
    queryFn: ({ signal }) => getTestSummary(scope, signal),
  });
}

/** D1 숫자 요약 · 작업별 보고서 */
export function useTestSummary(scope?: string) {
  return useQuery({ ...testSummaryQuery(scope), select: testSummaryFromApi });
}

/** D1 대시보드 분석 칸(정확도 · 탐지표 · 켬/끔 · 시나리오) */
export function useTestAnalysis() {
  return useQuery({ ...testSummaryQuery(), select: parseTestAnalysis });
}

/** D2 정기 시험 */
export function useRegression() {
  return useQuery({
    queryKey: queryKeys.regression(),
    queryFn: ({ signal }) => getRegressionRuns(undefined, signal),
    select: regressionFromApi,
  });
}

/** 지금 화면이 보는 BMS 조회를 모두 다시 부른다(수동 "지금 갱신") */
export function useRefetchBms() {
  const client = useQueryClient();
  return useCallback(
    () =>
      Promise.all([
        client.refetchQueries({ queryKey: queryKeys.devices(), type: 'active' }),
        client.refetchQueries({ queryKey: ['reading'], type: 'active' }),
      ]),
    [client],
  );
}
