import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { queryKeys } from '@/shared/api/client';
import { ApiError, describeApiError } from '@/shared/api/errors';
import { postControlDecision } from '../api/bms';
import { controlRequestsQuery } from '../api/queries';
import type { ControlRequest } from '../control/control-types';
import { controlRequestsFromApi } from '../model/control';

/** 만료 · 처리 상태를 반영하려고 목록을 주기적으로 다시 받는다 (계약: 5초, 실행 중 2초) */
const RELOAD_MS = 5_000;
const RELOAD_RUNNING_MS = 2_000;

type ControlListState =
  | { status: 'loading'; requests: ControlRequest[] }
  | { status: 'error'; requests: ControlRequest[]; message: string }
  | { status: 'ready'; requests: ControlRequest[] };

function byNewest(list: readonly ControlRequest[]): ControlRequest[] {
  return [...list].sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
}

/**
 * E3 목록(결정된 제안도 상태와 함께 온다)에 화면이 본 처리 이력을 합친다:
 * - 이 화면에서 결정한 제안: E4 뒤 다시 읽은 E3 상태
 * - 서버 목록에서 사라진 대기 제안(최근 목록 밖으로 밀림 등): 만료 시각이 지났으면 "만료", 아니면 "목록에서 빠짐(결과 미확인)"
 */
function mergePending(
  prev: readonly ControlRequest[],
  latest: readonly ControlRequest[],
  now: number,
): ControlRequest[] {
  const latestIds = new Set(latest.map((r) => r.id));
  const kept = prev.filter((r) => r.status !== 'pending' && !latestIds.has(r.id));
  const vanished = prev
    .filter((r) => r.status === 'pending' && !latestIds.has(r.id))
    .map((r): ControlRequest => {
      const expired = r.expiresAt !== null && Date.parse(r.expiresAt) <= now;
      return {
        ...r,
        status: expired ? 'expired' : 'closed',
        decidedAt: expired ? r.expiresAt : new Date(now).toISOString(),
      };
    });
  return byNewest([...latest, ...vanished, ...kept]);
}

/**
 * 제어 제안 목록(E3)과 승인 · 거절(E4). 목록은 React Query가 받고(실행 중이면 2초, 아니면 5초),
 * 이 훅은 화면이 본 이력(사라진 대기 제안 · 결정한 제안)을 합쳐 둔다.
 */
export function useControlRequests() {
  const client = useQueryClient();
  const [seen, setSeen] = useState<ControlRequest[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const running = seen.some((r) => r.status === 'approved' && r.execution === 'queued');
  const query = useQuery({
    ...controlRequestsQuery(),
    select: controlRequestsFromApi,
    refetchInterval: running ? RELOAD_RUNNING_MS : RELOAD_MS,
  });

  // 새 목록을 받을 때마다 화면 이력과 합친다(받은 목록이 바뀐 렌더에서 바로)
  const { data, dataUpdatedAt } = query;
  const [merged, setMerged] = useState<typeof data>(undefined);
  if (data && data !== merged) {
    setMerged(data);
    setSeen((prev) => mergePending(prev, data, dataUpdatedAt || Date.now()));
  }

  const list: ControlListState =
    query.isError && !query.isFetching
      ? { status: 'error', requests: seen, message: describeApiError(query.error) }
      : data || seen.length > 0
        ? { status: 'ready', requests: seen }
        : { status: 'loading', requests: seen };

  /**
   * 실패 뒤 서버 목록(E3)을 다시 받아 화면을 맞춘다. 그 제안이 아직 대기 중이면 오류는 그 행이 보여 주므로
   * 목록 위 알림은 두지 않는다(같은 경고를 두 번 읽지 않게). 행이 사라졌을 때만 목록 위에 알린다.
   */
  const resync = useCallback(
    async (requestId: string, message: string) => {
      try {
        const latest = await client.fetchQuery({ ...controlRequestsQuery(), staleTime: 0 });
        const stillPending = controlRequestsFromApi(latest).some(
          (r) => r.id === requestId && r.status === 'pending',
        );
        setNotice(stillPending ? null : `${requestId}: ${message} 목록을 새로 불러왔습니다.`);
      } catch {
        // 목록도 못 받으면 행이 그대로 남아 있으므로 오류는 행에서 보인다
        setNotice(null);
      }
    },
    [client],
  );

  /**
   * E4 승인 · 거절. 승인 메모 · 거절 사유는 E4 note로 보낸다(E3 audit[].detail에 남음).
   * 결정 뒤 E3를 다시 받아 그 제안의 서버 상태로 바꾸고, 설비 목록(C1)도 다시 받게 한다.
   */
  const decide = useCallback(
    async (
      req: ControlRequest,
      decision: 'approve' | 'reject',
      note: string | null,
      idempotencyKey: string,
    ) => {
      try {
        const result = await postControlDecision(req.id, decision, idempotencyKey, note);
        if (!result.accepted)
          throw new ApiError({
            kind: 'http',
            status: 409,
            message:
              '서버가 결정을 받아들이지 않았습니다. 목록을 새로 불러온 뒤 다시 시도해 주세요.',
            detail: `E4 accepted=false, status=${result.status}`,
          });
        const latest = await client.fetchQuery({ ...controlRequestsQuery(), staleTime: 0 });
        const decided = controlRequestsFromApi(latest).find((r) => r.id === req.id);
        if (!decided)
          throw new ApiError({ kind: 'format', detail: `E3 목록에 결정한 제안 ${req.id}가 없음` });
        setSeen((prev) => byNewest([decided, ...prev.filter((r) => r.id !== req.id)]));
        setNotice(null);
        void client.invalidateQueries({ queryKey: queryKeys.devices() });
      } catch (error) {
        await resync(req.id, describeApiError(error));
        throw error;
      }
    },
    [client, resync],
  );

  /** 로딩 화면 없이 목록만 다시 받는다 (진단이 제안을 새로 만들었을 때 등) */
  const refresh = useCallback(
    () => client.invalidateQueries({ queryKey: queryKeys.controlRequests() }),
    [client],
  );

  return {
    list,
    notice,
    dismissNotice: () => setNotice(null),
    retry: () => void query.refetch(),
    refresh,
    decide,
  };
}
