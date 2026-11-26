import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { server } from '@tests/msw/server';
import RegistryPage from './RegistryPage';

const ME = { userId: 'u1', email: 'm@example.com', name: '멤버', role: 'member' };
const IDENTIFIED = {
  vendor: 'LS',
  model: 'GIMAC-i',
  method: 'modbus',
  candidates: [{ profileId: 'prof_1', version: 2 }],
};

function renderPage(path = '/registry') {
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={query}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/registry" element={<RegistryPage />} />
          <Route path="/registry/:profileId" element={<RegistryPage />} />
          <Route path="/bms" element={<p>BMS 화면</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function identify(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByText('새 장치 자동 인식'));
  await user.type(screen.getByRole('textbox', { name: 'IP / 호스트' }), '10.0.0.5');
  await user.type(screen.getByRole('textbox', { name: '설비 이름' }), '2층 분전반');
  await user.click(screen.getByRole('button', { name: '장치 자동 인식' }));
  return screen.findByRole('button', { name: '이 프로파일로 연결' });
}

describe('설비 등록부', () => {
  it('멤버에게는 연결 버튼을 끄고 관리자 전용이라는 이유를 잇는다', async () => {
    server.use(
      http.get('*/v1/me', () => HttpResponse.json(ME)),
      http.post('*/v1/devices/identify', () => HttpResponse.json(IDENTIFIED)),
    );
    const user = userEvent.setup();
    renderPage();
    const connect = await identify(user);
    expect(connect).toBeDisabled();
    expect(connect).toHaveAccessibleDescription(
      '관리자만 연결할 수 있습니다. 관리자에게 요청하세요.',
    );
  });

  it('관리자는 맞는 프로파일로 연결하고 BMS 설비 화면으로 간다', async () => {
    server.use(
      http.get('*/v1/me', () => HttpResponse.json({ ...ME, role: 'admin' })),
      http.post('*/v1/devices/identify', () => HttpResponse.json(IDENTIFIED)),
      http.post('*/v1/devices', () =>
        HttpResponse.json({ deviceId: 'dev_9', status: 'online' }, { status: 201 }),
      ),
    );
    const user = userEvent.setup();
    renderPage();
    const connect = await identify(user);
    expect(screen.queryByText(/관리자만 연결할 수 있습니다/)).toBeNull();
    expect(connect).toBeEnabled();
    await user.click(connect);
    expect(await screen.findByText('BMS 화면')).toBeInTheDocument();
  });

  it('목록을 검색하고, 맞는 것이 없으면 안내한다', async () => {
    const user = userEvent.setup();
    renderPage();
    const list = await screen.findByRole('heading', { name: '프로파일 목록' });
    const section = list.closest('section')!;
    await within(section).findAllByRole('link');
    await user.type(screen.getByRole('textbox', { name: '프로파일 검색' }), '없는모델zz');
    expect(await screen.findByText('검색어를 바꾸어 주세요.')).toBeInTheDocument();
  });

  it('상세 화면은 버전 기록 표와 고른 판의 포인트 목록을 보인다', async () => {
    renderPage('/registry/prof_1');
    expect(await screen.findByRole('heading', { name: /버전 기록/ })).toBeInTheDocument();
    expect(await screen.findAllByRole('table')).not.toHaveLength(0);
    expect(screen.getByRole('link', { name: '설비 등록부 목록' })).toBeInTheDocument();
  });
});
