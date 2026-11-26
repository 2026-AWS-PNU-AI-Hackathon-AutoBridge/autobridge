// 화면 시험 도구: 시험마다 새 QueryClient(재시도 없음)와 MemoryRouter로 라우트를 그린다.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';

/** 지금 주소를 글로 보인다 — 이동했는지 시험이 확인한다 */
export function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

export type RouteSpec = { path: string; element: ReactNode };

/** routes를 initialEntry 주소에서 그린다. 돌려준 query는 시험 끝에 clear()한다 */
export function renderRoutes(
  initialEntry: string | { pathname: string; state?: unknown },
  routes: RouteSpec[],
) {
  const query = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  });
  const view = render(
    <QueryClientProvider client={query}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          {routes.map((r) => (
            <Route key={r.path} path={r.path} element={r.element} />
          ))}
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { query, ...view };
}
