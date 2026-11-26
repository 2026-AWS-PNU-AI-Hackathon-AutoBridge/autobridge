import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { server } from '@tests/msw/server';
import AppLayout from './AppLayout';

/** 좁은 화면(1024px 미만) 흉내. jsdom에는 matchMedia가 없다 */
function setNarrow(narrow: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: narrow && query.includes('max-width: 1023px'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
}

function renderLayout() {
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={query}>
      <MemoryRouter initialEntries={['/request']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/request" element={<p>본문</p>} />
            <Route path="/jobs" element={<p>진행 본문</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return query;
}

const sidebar = () => document.getElementById('app-sidebar')!;

describe('앱 셸', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, 'matchMedia');
  });

  it('화면 설정(톱니) 버튼은 없다', () => {
    const query = renderLayout();
    expect(screen.queryByRole('button', { name: '설정' })).toBeNull();
    query.clear();
  });

  it('프로필 메뉴는 Esc로 닫고 프로필 버튼으로 포커스를 돌려준다. 바깥을 눌러도 닫힌다', async () => {
    const user = userEvent.setup();
    const query = renderLayout();
    const button = screen.getByRole('button', { name: '사용자 프로필' });
    await user.click(button);
    screen.getByRole('button', { name: '로그아웃' }).focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: '로그아웃' })).toBeNull();
    expect(button).toHaveFocus();
    await user.click(button);
    await user.click(screen.getByText('본문'));
    expect(screen.queryByRole('button', { name: '로그아웃' })).toBeNull();
    query.clear();
  });

  it('머리말 · 상단 줄은 banner 랜드마크 하나에 들어 있다', () => {
    const query = renderLayout();
    const banners = screen.getAllByRole('banner');
    expect(banners).toHaveLength(1);
    expect(banners[0]).toContainElement(screen.getByRole('button', { name: '메뉴 열기' }));
    query.clear();
  });

  it('작업 목록을 못 받으면 검토 대기 건수를 모른다고 보인다', async () => {
    server.use(http.get('*/v1/jobs', () => HttpResponse.json({}, { status: 503 })));
    const query = renderLayout();
    const link = screen.getByRole('link', { name: /검토 대기/ });
    expect(link).toHaveTextContent('—');
    await waitFor(() => expect(link).toHaveTextContent('건수 알 수 없음'));
    query.clear();
  });

  it('넓은 화면에서는 사이드바를 막지 않는다', () => {
    setNarrow(false);
    const query = renderLayout();
    expect(sidebar()).not.toHaveAttribute('inert');
    query.clear();
  });

  it('좁은 화면: 닫힌 사이드바는 inert. 열면 첫 메뉴로, Esc로 닫으면 메뉴 버튼으로 포커스', async () => {
    setNarrow(true);
    const user = userEvent.setup();
    const query = renderLayout();
    expect(sidebar()).toHaveAttribute('inert');
    const menu = screen.getByRole('button', { name: '메뉴 열기' });
    await user.click(menu);
    expect(sidebar()).not.toHaveAttribute('inert');
    expect(screen.getByRole('link', { name: '홈' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(sidebar()).toHaveAttribute('inert');
    expect(screen.getByRole('button', { name: '메뉴 열기' })).toHaveFocus();
    query.clear();
  });

  it('좁은 화면: 메뉴 링크를 고르면 메뉴를 닫는다', async () => {
    setNarrow(true);
    const user = userEvent.setup();
    const query = renderLayout();
    await user.click(screen.getByRole('button', { name: '메뉴 열기' }));
    await user.click(screen.getByRole('link', { name: '처리 진행' }));
    expect(screen.getByText('진행 본문')).toBeInTheDocument();
    expect(sidebar()).toHaveAttribute('inert');
    query.clear();
  });

  it('좁은 화면: AI 대화창은 모달이다. 뒤쪽을 막고, 닫으면 연 버튼으로 포커스를 돌려준다', async () => {
    setNarrow(true);
    const user = userEvent.setup();
    const query = renderLayout();
    await user.click(screen.getByRole('button', { name: 'AI에게 묻기' }));
    const dialog = screen.getByRole('dialog', { name: 'AI 대화' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('textbox', { name: 'Agent 질문' })).toHaveFocus();
    expect(document.getElementById('app-content')!.parentElement).toHaveAttribute('inert');
    expect(sidebar()).toHaveAttribute('inert');
    expect(document.querySelector('header')).toHaveAttribute('inert');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.getElementById('app-content')!.parentElement).not.toHaveAttribute('inert');
    expect(screen.getByRole('button', { name: 'AI에게 묻기' })).toHaveFocus();
    query.clear();
  });

  it('넓은 화면: AI 대화창은 옆 패널이라 본문을 막지 않는다', async () => {
    setNarrow(false);
    const user = userEvent.setup();
    const query = renderLayout();
    await user.click(screen.getByRole('button', { name: 'AI에게 묻기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.getElementById('app-content')!.parentElement).not.toHaveAttribute('inert');
    await user.click(screen.getByRole('button', { name: 'AI 대화 닫기' }));
    expect(screen.getByRole('button', { name: 'AI에게 묻기' })).toHaveFocus();
    query.clear();
  });
});
