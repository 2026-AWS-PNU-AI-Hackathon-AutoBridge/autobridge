import { useQuery } from '@tanstack/react-query';
import { client, queryKeys, request, writeHeaders } from '@/shared/api/client';

/** A2 요청 해석 + 문서 종류 판별 */
export function useInterpretation(docKey: string, confirmedRequest: string) {
  return useQuery({
    queryKey: queryKeys.interpret(docKey, confirmedRequest),
    queryFn: ({ signal }) =>
      request(
        (s) =>
          client.POST('/v1/requests/interpret', {
            params: { header: writeHeaders() },
            body: { docKey, request: confirmedRequest },
            signal: s,
          }),
        { signal },
      ),
    enabled: !!docKey && !!confirmedRequest,
    staleTime: 30000,
  });
}
