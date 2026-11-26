import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { API_BASE, readCsrf } from '@/shared/api/client';
import { safeNext } from '@/shared/lib/safeUrl';
import { Button, ErrorBox } from '@/shared/ui';

type DevRole = 'admin' | 'member';

/**
 * 개발 서버 전용 로그인(백엔드 local 프로필의 POST /api/v1/auth/dev-login). 계약 밖 경로라 fetch로 직접 부른다.
 * 먼저 G1을 불러 XSRF-TOKEN 쿠키를 받고, 고른 역할의 세션을 만든다.
 */
export default function DevLoginButtons({ next }: { next: string | null }) {
  const navigate = useNavigate();
  const query = useQueryClient();
  const login = useMutation({
    mutationFn: async (role: DevRole) => {
      await fetch(`${API_BASE}/v1/me`, { credentials: 'same-origin' }).catch(() => undefined);
      const token = readCsrf();
      const response = await fetch(`${API_BASE}/v1/auth/dev-login`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'X-XSRF-TOKEN': decodeURIComponent(token) } : {}),
        },
        body: JSON.stringify({ role }),
      });
      if (!response.ok) throw new Error(`개발용 로그인에 실패했습니다 (${response.status}).`);
      query.clear();
    },
    onSuccess: () => {
      const target = new URL(safeNext(next), location.origin);
      navigate(target.pathname + target.search, { replace: true });
    },
  });
  return (
    <>
      <ErrorBox error={login.error} />
      <Button onClick={() => login.mutate('admin')}>개발용 로그인 · 관리자</Button>
      <Button onClick={() => login.mutate('member')}>개발용 로그인 · 일반 멤버</Button>
    </>
  );
}
