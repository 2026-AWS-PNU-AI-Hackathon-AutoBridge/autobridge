import { useQuery } from '@tanstack/react-query';
import { client, queryKeys, request } from '@/shared/api/client';

/** 근거 이미지 주소(서명 URL)는 10분 동안 유효하므로 9분 동안 다시 받지 않는다 */
const SIGNED_URL_FRESH_MS = 540_000;

/** B1 포인트 근거(매뉴얼 원문 · 쪽 그림 · 판독 결과). 포인트를 고르지 않았으면 부르지 않는다 */
export function useEvidence(jobId: string, pointId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.evidence(jobId, pointId ?? ''),
    queryFn: ({ signal }) =>
      request(
        (s) =>
          client.GET('/v1/jobs/{jobId}/points/{pointId}/evidence', {
            params: { path: { jobId, pointId: pointId ?? '' } },
            signal: s,
          }),
        { signal },
      ),
    enabled: !!pointId,
    staleTime: SIGNED_URL_FRESH_MS,
  });
}
