import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { server } from '@tests/msw/server';
import { useJob } from './index';

describe('작업 진행 조회(A5)', () => {
  it('없는 작업(404)이면 2초 주기 조회를 멈춘다', async () => {
    let calls = 0;
    server.use(
      http.get('http://localhost/api/v1/jobs/:id', () => {
        calls += 1;
        return HttpResponse.json(
          { title: '작업을 찾을 수 없습니다.', status: 404, code: 'NOT_FOUND', requestId: 'r' },
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }),
    );
    const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={query}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useJob('job_missing'), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    expect(calls).toBe(1);
    query.clear();
  });
});
