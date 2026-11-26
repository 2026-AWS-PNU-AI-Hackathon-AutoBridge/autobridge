import { client, queryKeys, request, writeHeaders } from '@/shared/api/client';
import { useApiMutation } from '@/shared/api/queries';
import type { Schema } from '@/types/api';

type ReviewChanges = Schema<'ReviewChanges'>;

/** B2 검토 요청 본문. 고친 칸이 있으면 edit(changes: unit · scale · wordOrder · choice), 없으면 ok */
export function reviewBody(
  pointId: string,
  changes: ReviewChanges | null,
  note: string,
): Schema<'ReviewRequest'> {
  return {
    pointId,
    decision: changes ? 'edit' : 'ok',
    changes,
    note: note || null,
  };
}

/** B2 포인트 검토 저장. 저장하면 작업(포인트 · 남은 항목)을 다시 받는다 */
export function useReviewPoint(jobId: string) {
  return useApiMutation(
    (body: Schema<'ReviewRequest'>) =>
      request((signal) =>
        client.POST('/v1/jobs/{jobId}/review', {
          params: { path: { jobId }, header: writeHeaders() },
          body,
          signal,
        }),
      ),
    [queryKeys.job(jobId)],
  );
}

/**
 * B3 최종 승인(관리자 전용). 같은 의도는 같은 멱등 키로 보낸다. 승인되면 작업 · 설비 목록 · 작업 목록 ·
 * 산출물을 다시 받는다 — 설비 목록(C1)을 쓰는 BMS 화면에도 새 설비가 바로 보인다.
 */
export function useApproveJob(jobId: string) {
  return useApiMutation(
    ({ body, key }: { body: Schema<'ApproveRequest'>; key: string }) =>
      request(
        (signal) =>
          client.POST('/v1/jobs/{jobId}/approve', {
            params: { path: { jobId }, header: writeHeaders(key) },
            body,
            signal,
          }),
        { idempotent: true },
      ),
    [queryKeys.job(jobId), queryKeys.devices(), queryKeys.jobs(), queryKeys.artifacts(jobId)],
  );
}
