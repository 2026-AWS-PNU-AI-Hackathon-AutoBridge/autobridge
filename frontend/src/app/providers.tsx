import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { retryQuery } from '@/shared/api/client';
const query = new QueryClient({
  defaultOptions: {
    queries: { retry: retryQuery, refetchOnWindowFocus: false },
    mutations: { retry: 0 },
  },
});
export default function Providers({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={query}>{children}</QueryClientProvider>;
}
