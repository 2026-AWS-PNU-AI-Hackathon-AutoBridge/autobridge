import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { ApiError, client, queryKeys, request } from '../client';
import { isTerminal } from '@/shared/lib/jobStatus';

/** G1 로그인한 사용자 */
export function useMe() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: ({ signal }) => request((s) => client.GET('/v1/me', { signal: s }), { signal }),
    retry: false,
    staleTime: 60_000,
  });
}

/**
 * 로그인한 사용자의 역할. 관리자 전용 쓰기(B3 승인 · E4 제어 결정 · F4 등록부 연결)를 화면에서 미리 막을 때 쓴다.
 * 역할을 아직 모르면(조회 중 · 실패) isAdmin은 false다 — 버튼을 끄고, 서버가 마지막으로 다시 검사한다.
 */
export function useRole() {
  const me = useMe();
  const role = me.data?.role ?? null;
  return { role, isAdmin: role === 'admin', known: role !== null };
}

/** 없는 작업(404) · 권한 없음(403)처럼 다시 물어도 같은 답인 오류 */
function isFinalError(error: unknown) {
  return error instanceof ApiError && error.status >= 400 && error.status < 500;
}

/** A5 작업 진행. 끝난 상태가 되거나 4xx로 실패하면 2초 주기 조회를 멈춘다 */
export function useJob(id: string, points = false) {
  return useQuery({
    queryKey: queryKeys.job(id, points),
    queryFn: ({ signal }) =>
      request(
        (s) =>
          client.GET('/v1/jobs/{jobId}', {
            params: { path: { jobId: id }, query: points ? { include: 'points' } : {} },
            signal: s,
          }),
        { signal },
      ),
    enabled: !!id,
    refetchInterval: points
      ? false
      : (q) => {
          if (isFinalError(q.state.error)) return false;
          return q.state.data && isTerminal(q.state.data.status) ? false : 2000;
        },
  });
}

/**
 * A7 연동 작업 목록(type=integration, 최근 100건). 대화 · 진단 · 고장 시험 작업이 많아도 첫 쪽에서 연동 작업이
 * 밀려나지 않게 서버에서 거른다
 */
export function useJobs() {
  return useQuery({
    queryKey: queryKeys.jobs(),
    queryFn: ({ signal }) =>
      request(
        (s) =>
          client.GET('/v1/jobs', {
            params: { query: { type: 'integration', limit: 100 } },
            signal: s,
          }),
        { signal },
      ),
    refetchInterval: 5000,
  });
}

/**
 * C1 설비 목록 조회. 연동 화면(현장 main)과 BMS 화면(모든 현장)이 같은 queryFn · 키 규칙을 쓴다.
 * 응답은 계약 모양 그대로 캐시에 두고, 화면 모델이 필요하면 쓰는 쪽에서 select로 바꾼다.
 */
export function devicesQuery(site?: string) {
  return queryOptions({
    queryKey: queryKeys.devices(site),
    queryFn: ({ signal }) =>
      request((s) => client.GET('/v1/devices', { params: { query: { site } }, signal: s }), {
        signal,
      }),
  });
}

/** C1 설비 목록(현장 main) */
export function useDevices(site = 'main') {
  return useQuery({ ...devicesQuery(site), refetchInterval: 10_000 });
}

/** C2는 설비마다 따로 부르므로 한꺼번에 보내는 요청 수를 줄인다(건물 전체를 열 때) */
const READING_CONCURRENCY = 4;
let readingsInFlight = 0;
const readingQueue: (() => void)[] = [];
async function limitReading<T>(run: () => Promise<T>): Promise<T> {
  if (readingsInFlight >= READING_CONCURRENCY)
    await new Promise<void>((resolve) => readingQueue.push(resolve));
  readingsInFlight += 1;
  try {
    return await run();
  } finally {
    readingsInFlight -= 1;
    readingQueue.shift()?.();
  }
}

/**
 * C2 설비 최신 값. 404는 아직 측정값이 없다는 뜻(게이트웨이가 읽기 전 · 방금 등록)이라 오류가 아니라 null이다.
 * 응답은 계약 모양 그대로 캐시에 둔다.
 */
export function readingQuery(deviceId: string) {
  return queryOptions({
    queryKey: queryKeys.reading(deviceId),
    queryFn: ({ signal }) =>
      limitReading(async () => {
        try {
          return await request(
            (s) =>
              client.GET('/v1/devices/{deviceId}/points', {
                params: { path: { deviceId } },
                signal: s,
              }),
            { signal },
          );
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) return null;
          throw error;
        }
      }),
  });
}

/** 쓰기 요청 훅. 성공하면 넘긴 조회 키들을 다시 불러온다 */
export function useApiMutation<V, T>(
  mutationFn: (variables: V) => Promise<T>,
  invalidate: readonly QueryKey[] = [],
) {
  const query = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async () => {
      await Promise.all(invalidate.map((queryKey) => query.invalidateQueries({ queryKey })));
    },
  });
}
