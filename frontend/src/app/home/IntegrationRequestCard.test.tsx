import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { server } from '@tests/msw/server';
import IntegrationRequestCard from './IntegrationRequestCard';

const item = (jobId: string, status: string, updatedAt: string) => ({
  jobId,
  type: 'integration',
  status,
  stage: null,
  deviceName: `미터 ${jobId}`,
  progress: { done: 2, total: 8 },
  createdAt: updatedAt,
  updatedAt,
});

function renderCard() {
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={query}>
      <MemoryRouter>
        <IntegrationRequestCard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return query;
}

describe('홈 연동 요청 카드', () => {
  it('최근 연동 작업 3건을 새것부터 보이고, 검토 대기는 검토 화면으로 잇는다', async () => {
    server.use(
      http.get('*/v1/jobs', () =>
        HttpResponse.json({
          items: [
            item('a', 'running', '2026-11-20T01:00:00Z'),
            item('b', 'review', '2026-11-22T01:00:00Z'),
            item('c', 'failed', '2026-11-21T01:00:00Z'),
            item('d', 'done', '2026-11-19T01:00:00Z'),
          ],
          nextCursor: null,
        }),
      ),
    );
    const query = renderCard();
    const list = await screen.findByRole('list');
    const links = within(list).getAllByRole('link');
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAttribute('href', '/jobs/b/review');
    expect(links[0]).toHaveTextContent('검토 대기');
    expect(links[1]).toHaveAttribute('href', '/jobs/c');
    expect(links[1]).toHaveTextContent('실패');
    query.clear();
  });

  it('목록이 비었으면 알린다', async () => {
    server.use(http.get('*/v1/jobs', () => HttpResponse.json({ items: [], nextCursor: null })));
    const query = renderCard();
    expect(await screen.findByText('아직 연동 요청이 없습니다.')).toBeInTheDocument();
    query.clear();
  });

  it('목록을 받지 못하면 경고를 보인다', async () => {
    server.use(http.get('*/v1/jobs', () => HttpResponse.json({}, { status: 500 })));
    const query = renderCard();
    expect(await screen.findByRole('alert')).toHaveTextContent('작업 목록을 불러오지 못했습니다.');
    query.clear();
  });
});
