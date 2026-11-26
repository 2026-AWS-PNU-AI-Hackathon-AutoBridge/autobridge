import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { server } from '@tests/msw/server';
import AppRoutes from './router';

function renderRoutes(path: string) {
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={query}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return query;
}

const unauthorized = () =>
  HttpResponse.json(
    {
      type: 'about:blank',
      title: '로그인이 필요합니다.',
      status: 401,
      detail: '',
      instance: '/v1/me',
      code: 'UNAUTHORIZED',
      requestId: 'r',
    },
    { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
  );

describe('라우터', () => {
  it('로그인 없이 여는 개인정보처리방침은 제목을 바꾼다', async () => {
    const query = renderRoutes('/privacy');
    expect(
      await screen.findByRole('heading', { level: 1, name: '개인정보처리방침' }),
    ).toBeVisible();
    expect(document.title).toBe('개인정보처리방침 · AutoBridge');
    query.clear();
  });

  it('세션이 없으면 보던 화면을 next로 들고 로그인 화면으로 간다', async () => {
    server.use(http.get('*/v1/me', unauthorized));
    const query = renderRoutes('/registry');
    expect(
      await screen.findByText(
        '로그인이 필요합니다. 다시 로그인하면 보던 화면으로 돌아갑니다.',
        {},
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(document.title).toBe('로그인 · AutoBridge');
    query.clear();
  });

  it('없는 주소는 셸 안에서 안내하고, 홈 링크로 옮기면 제목 · 포커스 · 알림이 바뀐다', async () => {
    const user = userEvent.setup();
    const query = renderRoutes('/없는주소');
    expect(
      await screen.findByRole('heading', { level: 1, name: '페이지를 찾을 수 없습니다.' }),
    ).toBeVisible();
    expect(document.title).toBe('페이지를 찾을 수 없음 · AutoBridge');
    await user.click(screen.getByRole('link', { name: '처리 진행' }));
    expect(await screen.findByRole('heading', { level: 1, name: '처리 진행' })).toHaveFocus();
    expect(document.title).toBe('처리 진행 · AutoBridge');
    expect(await screen.findByText('처리 진행 화면')).toHaveAttribute('role', 'status');
    query.clear();
  });
});
