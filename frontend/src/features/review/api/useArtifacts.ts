import { useQuery } from '@tanstack/react-query';
import { client, queryKeys, request } from '@/shared/api/client';

/** 산출물 서명 URL은 10분 동안 유효하므로 9분 동안 다시 받지 않는다 */
const SIGNED_URL_FRESH_MS = 540_000;

/** B4 산출물 목록. 승인 전에는 서버에 산출물이 없으므로 승인된 연동 작업에서만 부른다 */
export function useArtifacts(jobId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.artifacts(jobId),
    queryFn: ({ signal }) =>
      request(
        (s) => client.GET('/v1/jobs/{jobId}/artifacts', { params: { path: { jobId } }, signal: s }),
        { signal },
      ),
    enabled: !!jobId && enabled,
    staleTime: SIGNED_URL_FRESH_MS,
  });
}
