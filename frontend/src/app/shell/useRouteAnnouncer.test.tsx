import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { RouteAnnouncer } from './RouteAnnouncer';

function Page({ title }: { title: string }) {
  return (
    <main>
      <h1>{title}</h1>
      <Link to="/jobs">처리 진행으로</Link>
      <Link to="/registry">등록부로</Link>
      <Link to="/request">요청으로</Link>
      <Link to="/late">늦은 화면으로</Link>
    </main>
  );
}

/** 지연 로딩 화면: 제목이 늦게 생긴다 */
let release: () => void = () => {};
const Slow = lazy(
  () =>
    new Promise<{ default: () => React.JSX.Element }>((resolve) => {
      release = () => resolve({ default: () => <Page title="설비 등록부" /> });
    }),
);

/** 스스로 입력칸에 포커스를 주는 화면 */
function AutoFocusPage() {
  return (
    <main>
      <h1>연동 요청</h1>
      <input aria-label="설비 이름" autoFocus />
    </main>
  );
}

/** 데이터를 받은 뒤에야 제목을 그리는 화면 */
function LatePage() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 30);
    return () => clearTimeout(timer);
  }, []);
  return <main>{ready ? <h1>늦은 화면</h1> : <p>불러오는 중</p>}</main>;
}

function renderApp(start = '/') {
  return render(
    <MemoryRouter initialEntries={[start]}>
      <RouteAnnouncer />
      <Suspense fallback={<p>불러오는 중</p>}>
        <Routes>
          <Route path="/" element={<Page title="운영 대시보드" />} />
          <Route path="/jobs" element={<Page title="처리 진행" />} />
          <Route path="/registry" element={<Slow />} />
          <Route path="/request" element={<AutoFocusPage />} />
          <Route path="/late" element={<LatePage />} />
        </Routes>
      </Suspense>
    </MemoryRouter>,
  );
}

describe('화면 이동 알림', () => {
  it('첫 화면은 문서 제목만 바꾸고 포커스 · 알림은 그대로 둔다', () => {
    renderApp('/');
    expect(document.title).toBe('운영 대시보드 · AutoBridge');
    expect(screen.getByRole('status')).toHaveTextContent('');
    expect(document.activeElement).toBe(document.body);
  });

  it('경로가 바뀌면 제목을 바꾸고 본문 h1로 포커스를 옮기고 알린다', async () => {
    const user = userEvent.setup();
    renderApp('/');
    await user.click(screen.getByRole('link', { name: '처리 진행으로' }));
    expect(document.title).toBe('처리 진행 · AutoBridge');
    const heading = screen.getByRole('heading', { level: 1, name: '처리 진행' });
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(await screen.findByText('처리 진행 화면')).toHaveAttribute('id', 'route-announcer');
  });

  it('지연 로딩 화면은 h1이 생기면 그때 포커스를 옮긴다', async () => {
    const user = userEvent.setup();
    renderApp('/');
    await user.click(screen.getByRole('link', { name: '등록부로' }));
    await act(async () => release());
    expect(await screen.findByRole('heading', { level: 1, name: '설비 등록부' })).toHaveFocus();
    expect(document.title).toBe('설비 등록부 · AutoBridge');
  });

  it('화면이 스스로 옮긴 포커스(autoFocus)는 빼앗지 않는다', async () => {
    const user = userEvent.setup();
    renderApp('/');
    await user.click(screen.getByRole('link', { name: '요청으로' }));
    expect(screen.getByRole('textbox', { name: '설비 이름' })).toHaveFocus();
  });

  it('제목이 데이터를 받은 뒤 그려져도 생기는 대로 포커스를 옮긴다', async () => {
    const user = userEvent.setup();
    renderApp('/');
    await user.click(screen.getByRole('link', { name: '늦은 화면으로' }));
    expect(await screen.findByRole('heading', { level: 1, name: '늦은 화면' })).toHaveFocus();
    expect(document.title).toBe('페이지를 찾을 수 없음 · AutoBridge');
  });
});
