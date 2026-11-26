import { client, queryKeys, request, writeHeaders } from '../client';
import type { JobCreate } from '@/types/api';
import { useApiMutation } from './index';

/**
 * A4 연동 작업 만들기. 연동 요청 화면과 처리 진행 화면(같은 입력으로 다시 실행)이 같이 쓴다.
 * 같은 의도는 같은 멱등 키로 보내고, 성공하면 작업 목록을 다시 받는다.
 */
export function useCreateJob() {
  return useApiMutation(
    ({ body, key }: { body: JobCreate; key: string }) =>
      request(
        (signal) =>
          client.POST('/v1/jobs', { params: { header: writeHeaders(key) }, body, signal }),
        { idempotent: true },
      ),
    [queryKeys.jobs()],
  );
}
