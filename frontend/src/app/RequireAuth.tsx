import { useEffect } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { useMe } from '@/shared/api/queries';
import { ApiError } from '@/shared/api/errors';
import { takeNext } from '@/shared/lib/authNext';
import { Loading, ErrorBox } from '@/shared/ui';

export default function RequireAuth() {
  const me = useMe();
  const loc = useLocation();
  const navigate = useNavigate();
  const here = loc.pathname + loc.search;
  const loginUrl = '/login?next=' + encodeURIComponent(here);

  // 다른 요청이 401을 받으면(세션 만료) 로그인 화면으로 보낸다
  useEffect(() => {
    const unauthorized = () => navigate(loginUrl, { replace: true });
    window.addEventListener('autobridge:unauthorized', unauthorized);
    return () => window.removeEventListener('autobridge:unauthorized', unauthorized);
  }, [loginUrl, navigate]);

  // Google 로그인을 다녀온 뒤 처음 성공하면, 로그인 전에 보던 화면으로 돌려보낸다
  const ready = me.isSuccess;
  useEffect(() => {
    if (!ready) return;
    const next = takeNext();
    if (next && next !== here) navigate(next, { replace: true });
  }, [ready, here, navigate]);

  if (me.isPending) return <Loading />;
  if (me.error instanceof ApiError && me.error.status === 401)
    return <Navigate replace to={loginUrl} />;
  if (me.error) return <ErrorBox error={me.error} retry={() => me.refetch()} />;
  return <Outlet />;
}
