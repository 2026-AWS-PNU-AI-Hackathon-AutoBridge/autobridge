import { useMutation } from '@tanstack/react-query';
import { client, request, writeHeaders } from '@/shared/api/client';

/**
 * 로그아웃은 세션만 끝낸다. 남은 화면 캐시는 로그인 화면이 뜰 때 지운다(LoginPage) — 여기서 바로 지우면
 * 아직 떠 있는 작업 공간이 지워진 쿼리를 다시 불러 401이 난다.
 */
export function useLogout() {
  return useMutation({
    mutationFn: async () => {
      await request((signal) =>
        client.POST('/v1/auth/logout', { params: { header: writeHeaders() }, signal }),
      );
    },
  });
}
