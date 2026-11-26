import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { it, expect } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '@tests/msw/server';
import { sample } from '@tests/msw/handlers';
import type { Job } from '@/types/api';
import { useJob } from './index';
it('terminal job stops polling after first response', async () => {
  let calls = 0;
  server.use(
    http.get('http://localhost/api/v1/jobs/finished', () => {
      calls++;
      return HttpResponse.json({ ...sample<Job>('A5.res'), status: 'review' });
    }),
  );
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { result, unmount } = renderHook(() => useJob('finished'), {
    wrapper: ({ children }) => <QueryClientProvider client={query}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  await new Promise((resolve) => setTimeout(resolve, 2200));
  expect(calls).toBe(1);
  unmount();
  query.clear();
});
