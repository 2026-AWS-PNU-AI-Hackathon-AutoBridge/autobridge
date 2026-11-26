// BMS 화면 시험 도우미: React Query 클라이언트와 라우터를 감싸 그린다. 서버는 MSW 시험 더블(tests/msw)이 맡는다.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, renderHook } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';

/** 시험마다 새 캐시. 다시 시도는 끄고(실패를 바로 보이게) 캐시는 시험 동안 유지한다 */
export function createTestClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchOnWindowFocus: false },
      mutations: { retry: 0 },
    },
  });
}

function Providers({
  client,
  path,
  route,
  children,
}: {
  client: QueryClient;
  path: string;
  route?: string;
  children: ReactNode;
}) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        {route ? (
          <Routes>
            <Route path={route} element={children} />
          </Routes>
        ) : (
          children
        )}
      </MemoryRouter>
    </QueryClientProvider>
  );
}

/** 화면 하나를 그린다. route를 주면 그 경로 패턴(예: /agent/:jobId)으로 그린다 */
export function renderWithClient(
  ui: ReactElement,
  {
    client = createTestClient(),
    path = '/',
    route,
  }: { client?: QueryClient; path?: string; route?: string } = {},
) {
  const result = render(
    <Providers client={client} path={path} route={route}>
      {ui}
    </Providers>,
  );
  return { ...result, client };
}

/** 훅 하나를 React Query · 라우터 안에서 돌린다 */
export function renderHookWithClient<T>(hook: () => T, client = createTestClient()) {
  const result = renderHook(hook, {
    wrapper: ({ children }) => (
      <Providers client={client} path="/">
        {children}
      </Providers>
    ),
  });
  return { ...result, client };
}
