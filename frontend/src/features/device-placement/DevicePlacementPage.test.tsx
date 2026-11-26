import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { server } from '@tests/msw/server';
import { sample } from '@tests/msw/handlers';
import { ApiError } from '@/shared/api/errors';
import { writeDevicePlacement } from '@/shared/lib/devicePlacement';
import type { Schema } from '@/types/api';
import DevicePlacementPage from './DevicePlacementPage';
import { placementConnection, placementMetrics } from './placementReading';
import { describePosition } from './floorMap';
import { summarizePoints } from './pointSummary';

const reading = (over: Partial<Schema<'Reading'>> = {}): Schema<'Reading'> => ({
  ...sample<Schema<'Reading'>>('C2.res'),
  ts: '2026-11-21T05:20:00Z',
  volt: 230.44,
  curr: 5.06,
  powerKw: 1.234,
  energyKwh: 4321.06,
  status: 'ok',
  ...over,
});

function renderPage(
  withDraft = true,
  at: { x: number | null; y: number | null } = { x: 40, y: 60 },
) {
  if (withDraft)
    writeDevicePlacement({
      jobId: 'job_t',
      deviceId: 'dev_new',
      deviceName: '새 미터',
      floor: '3F',
      pointLabels: [],
      ...at,
    });
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={query}>
      <MemoryRouter initialEntries={['/jobs/job_t/complete']}>
        <Routes>
          <Route path="/jobs/:jobId/complete" element={<DevicePlacementPage />} />
          <Route path="/bms" element={<p>BMS 현황</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return query;
}

afterEach(() => sessionStorage.clear());

describe('연동 완료 화면 측정값(C2)', () => {
  it('값을 지어내지 않고 C2 값을 그대로 보여 준다', () => {
    const m = placementMetrics(reading());
    expect(m.map((x) => x.value)).toEqual(['230.4', '5.1', '1.23', '4,321.1']);
    expect(placementConnection(reading(), null).text).toMatch(/^수신 중 · 마지막 수신/);
  });

  it('값이 없거나 통신이 끊기면 "—"와 수신 대기 · 통신 끊김', () => {
    expect(placementMetrics(undefined).every((x) => x.value === '—')).toBe(true);
    expect(placementMetrics(reading(), 'offline').every((x) => x.value === '—')).toBe(true);
    expect(placementConnection(undefined, null).text).toMatch(/^수신 대기/);
    const notFound = new ApiError({ kind: 'http', status: 404, code: 'NOT_FOUND' });
    expect(placementConnection(undefined, notFound)).toMatchObject({ tone: 'waiting' });
    expect(placementConnection(reading(), null, 'offline').text).toMatch(/^통신 끊김/);
    expect(placementConnection(reading(), null, 'alarm').state).toBe('경보');
    expect(placementConnection(reading({ status: 'out_of_range' }), null, 'online').state).toBe(
      '범위 밖 값',
    );
  });

  it('B3 결과의 deviceId로 C2를 불러 표시한다', async () => {
    let asked = '';
    server.use(
      http.get('http://localhost/api/v1/devices/:id/points', ({ params }) => {
        asked = String(params.id);
        return HttpResponse.json(reading());
      }),
    );
    const query = renderPage();
    expect(await screen.findByText('230.4')).toBeInTheDocument();
    expect(asked).toBe('dev_new');
    expect(screen.getByRole('status')).toHaveTextContent(/수신 중/);
    expect(screen.queryByText('221.2')).toBeNull();
    query.clear();
  });

  it('C2가 아직 없으면(404) 수신 대기로 둔다', async () => {
    server.use(
      http.get('http://localhost/api/v1/devices/:id/points', () =>
        HttpResponse.json(
          {
            type: 'about:blank',
            title: '설비를 찾을 수 없습니다.',
            status: 404,
            detail: '',
            instance: '/devices/dev_new/points',
            code: 'NOT_FOUND',
            requestId: 'r',
          },
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );
    const query = renderPage();
    // 알림 영역에는 상태만, 덧붙임(안내 · 시각)은 영역 밖에 보인다
    expect(await screen.findByText(/게이트웨이가 첫 값을 보내면/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/^수신 대기$/);
    query.clear();
  });

  it('이 브라우저에 위치 초안이 없으면 승인된 작업(A5)의 설비로 시작하고, 승인 전이면 안내한다', async () => {
    let status = 'approved';
    server.use(
      http.get('http://localhost/api/v1/jobs/:id', () =>
        HttpResponse.json({
          ...sample<Schema<'Job'>>('A5.res'),
          jobId: 'job_t',
          status,
          device: { name: '다른 탭 미터', site: 'main', floor: '2F', deviceId: 'dev_other' },
        }),
      ),
      http.get('http://localhost/api/v1/devices/:id/points', () => HttpResponse.json(reading())),
    );
    let query = renderPage(false);
    expect(await screen.findByText(/2F · 다른 탭 미터/)).toBeInTheDocument();
    query.clear();
    cleanup();
    status = 'review';
    query = renderPage(false);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '완료된 설비 정보를 찾지 못했습니다',
    );
    query.clear();
  });

  it('위치 확정은 C6로 서버에 저장(0~1 비율)한 뒤 BMS로 간다 · 실패하면 머물며 오류를 보인다', async () => {
    const bodies: unknown[] = [];
    let fail = true;
    server.use(
      http.get('http://localhost/api/v1/devices/:id/points', () => HttpResponse.json(reading())),
      http.put('http://localhost/api/v1/devices/:id/location', async ({ request, params }) => {
        bodies.push({ id: params.id, body: await request.json() });
        if (fail)
          return HttpResponse.json(
            {
              type: 'about:blank',
              title: '권한이 없습니다.',
              status: 403,
              detail: '',
              instance: '/x',
              code: 'FORBIDDEN',
              requestId: 'r',
            },
            { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
          );
        return HttpResponse.json({
          deviceId: params.id,
          location: { floor: '3F', x: 0.4, y: 0.6 },
        });
      }),
    );
    const query = renderPage();
    const button = screen.getByRole('button', { name: '위치 확정하고 BMS 현황 보기' });
    await userEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('권한이 없습니다.');
    expect(bodies).toEqual([{ id: 'dev_new', body: { floor: '3F', x: 0.4, y: 0.6 } }]);
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: '위치 확정하고 BMS 현황 보기' }));
    expect(await screen.findByText('BMS 현황')).toBeInTheDocument();
    expect(bodies).toHaveLength(2);
    query.clear();
  });

  it('C2를 다시 받아 시각만 바뀌면 알림 영역 문장은 그대로다', async () => {
    let n = 0;
    server.use(
      http.get('http://localhost/api/v1/devices/:id/points', () =>
        HttpResponse.json(reading({ ts: `2026-11-21T05:20:0${n++ % 10}Z` })),
      ),
    );
    const query = renderPage();
    const status = await screen.findByRole('status');
    await waitFor(() => expect(status).toHaveTextContent('수신 중'));
    expect(status.textContent).toBe('수신 중');
    expect(status.parentElement).toHaveTextContent(/마지막 수신/);
    query.clear();
  });
});

const stored = () => JSON.parse(sessionStorage.getItem('autobridge.device-placement.job_t')!);

describe('위치 지정 도면(키보드)', () => {
  it('핀이 없을 때 Enter를 누르면 가운데(50,50)에 놓고 위치를 설명한다', async () => {
    const user = userEvent.setup();
    const query = renderPage(true, { x: null, y: null });
    const plan = screen.getByRole('button', { name: /설비 위치 선택 도면/ });
    // 안내는 저절로 사라지지 않고 닫기 버튼으로 닫는다
    expect(screen.getByRole('button', { name: '위치 선택 안내 닫기' })).toBeInTheDocument();
    plan.focus();
    await user.keyboard('{Enter}');
    expect(plan).toHaveAccessibleDescription(`핀 위치 ${describePosition(50, 50)}`);
    expect(stored()).toMatchObject({ x: 50, y: 50 });
    // 이미 핀이 있으면 Enter는 핀을 옮기지 않는다
    await user.keyboard('{ArrowRight}{ArrowRight}{Enter}');
    expect(stored()).toMatchObject({ x: 54, y: 50 });
    // 방향키로 옮긴 뒤 멈추면 새 위치를 한 번 알린다
    expect(
      await screen.findByText(
        `핀 위치 ${describePosition(54, 50)}`,
        { selector: '[aria-live]' },
        { timeout: 2000 },
      ),
    ).toBeInTheDocument();
    query.clear();
  });

  it('안내 닫기 버튼으로 안내를 닫는다', async () => {
    const user = userEvent.setup();
    const query = renderPage(true, { x: null, y: null });
    await user.click(screen.getByRole('button', { name: '위치 선택 안내 닫기' }));
    expect(screen.queryByText('설비 위치를 선택해 주세요')).toBeNull();
    query.clear();
  });

  it('핀 위치를 가로 · 세로와 가까운 방 이름으로 말한다', () => {
    expect(describePosition(64, 38)).toBe('가로 64 · 세로 38, 코어 근처');
    expect(describePosition(10, 60)).toMatch(/서측 사무 공간 근처$/);
  });
});

describe('승인된 포인트 요약', () => {
  const base = () => sample<Schema<'Job'>>('A5.res').points[0]!;
  const point = (labelKo: string, fc: number) => ({
    ...base(),
    labelKo,
    source: { ...base().source, fc },
  });

  it('쓰기 함수 코드는 명령으로 따로 나눈다', () => {
    expect(
      summarizePoints([point('평균 전압', 3), point('ALL DATA RESET', 6), point('주파수', 4)], []),
    ).toEqual({ reads: ['평균 전압', '주파수'], writes: ['ALL DATA RESET'] });
    expect(summarizePoints(undefined, ['전압'])).toEqual({ reads: ['전압'], writes: [] });
  });

  it('포인트가 많으면 개수와 앞 몇 개만 보이고 나머지는 접는다', async () => {
    server.use(
      http.get('http://localhost/api/v1/jobs/:id', () =>
        HttpResponse.json({
          ...sample<Schema<'Job'>>('A5.res'),
          jobId: 'job_t',
          status: 'approved',
          device: { name: '미터', site: 'main', floor: '2F', deviceId: 'dev_new' },
          points: [
            ...Array.from({ length: 8 }, (_, i) => point(`읽기${i}`, 3)),
            point('ALL DATA RESET', 6),
          ],
        }),
      ),
      http.get('http://localhost/api/v1/devices/:id/points', () => HttpResponse.json(reading())),
    );
    const query = renderPage(false);
    expect(await screen.findByText('읽기 포인트 8개')).toBeInTheDocument();
    expect(screen.getByText('나머지 읽기 포인트 3개 보기')).toBeInTheDocument();
    expect(screen.getByText('쓰기 명령 1개').parentElement).toHaveTextContent('ALL DATA RESET');
    query.clear();
  });
});
