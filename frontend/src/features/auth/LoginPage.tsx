import { lazy, Suspense, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import logoUrl from '@/assets/autobridge-logo.png';
import { API_BASE } from '@/shared/api/client';
import { rememberNext } from '@/shared/lib/authNext';
import { safeNext } from '@/shared/lib/safeUrl';
import { Button } from '@/shared/ui';

// 개발 서버(pnpm dev)에서만 불러온다. 운영 빌드에는 이 코드와 경로가 들어가지 않는다.
const DevLoginButtons = import.meta.env.DEV ? lazy(() => import('./DevLoginButtons')) : null;

export default function LoginPage() {
  const [params] = useSearchParams();
  const query = useQueryClient();
  // 세션이 끝났거나 로그인 없이 화면 주소로 들어오면 next에 보던 화면이 온다(RequireAuth)
  const returning = safeNext(params.get('next')) !== '/';
  // 로그인 화면이 뜨면(로그아웃 · 세션 만료) 앞 세션의 화면 캐시를 지운다
  useEffect(() => query.clear(), [query]);
  return (
    <main className="login">
      <section className="ab-card">
        <img className="login-logo" src={logoUrl} width={1086} height={362} alt="AutoBridge" />
        <h1 tabIndex={-1}>매뉴얼에서 연결까지.</h1>
        <p>엔지니어의 설비 연동 작업 공간</p>
        {returning && (
          <p className="ab-notice" role="status">
            로그인이 필요합니다. 다시 로그인하면 보던 화면으로 돌아갑니다.
          </p>
        )}
        <Button
          primary
          onClick={() => {
            // OAuth를 다녀오면 백엔드가 늘 /로 보내므로, 돌아갈 화면은 여기 적어 두고 로그인 뒤 연다
            rememberNext(params.get('next'));
            window.location.href = `${API_BASE}/oauth2/authorization/google`;
          }}
        >
          Google로 로그인
        </Button>
        {DevLoginButtons && (
          <Suspense fallback={null}>
            <DevLoginButtons next={params.get('next')} />
          </Suspense>
        )}
        <p className="login-links">
          <Link to="/privacy">개인정보처리방침</Link>
        </p>
      </section>
    </main>
  );
}
