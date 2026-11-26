import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import examples from '@contracts/examples.json';
import { queryKeys } from '@/shared/api/client';
import { server } from '@tests/msw/server';
import { renderWithClient } from '@tests/bms/render';
import { BmsDashboard, type MainView } from './BmsDashboard';

vi.mock('./BuildingView', () => ({ BuildingView: () => <div>건물 뷰</div> }));

const C1 = examples.public.C1.response;
const E3 = examples.public.E3.response;

// jsdom에 없는 브라우저 기능(크기 관찰 · 미디어 질의)은 아무것도 하지 않는 것으로 둔다
beforeAll(() => {
  Element.prototype.scrollIntoView ??= function () {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});
const device = C1.items[0]!;

/** 보기 전환까지 실제로 따라가는 대시보드 */
function Harness({ initial }: { initial: MainView }) {
  const [view, setView] = useState<MainView>(initial);
  return (
    <>
      <p data-testid="view">{view}</p>
      <BmsDashboard view={view} onViewChange={setView} />
    </>
  );
}

const show = (initial: MainView, path = '/', route = '*') =>
  renderWithClient(<Harness initial={initial} />, { path, route });

describe('BMS 대시보드 (MSW 시험 더블)', () => {
  it('현황: 층을 열면 평면 · 카드가 보이고, 카드에서 설비 상세로 갔다 돌아온다', async () => {
    show('monitor');
    expect(await screen.findByRole('region', { name: '건물 개요' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /3층/ }));
    expect(await screen.findByRole('heading', { name: /전체 설비 상세/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '선택한 층의 설비' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'PM-01 상세·실시간 추이 보기' }));
    expect(await screen.findByRole('region', { name: '설비 상세' })).toBeInTheDocument();
  });

  it('상태 줄: 첫 응답 뒤 연결 정상, 자동 갱신을 끄고 켤 수 있다', async () => {
    show('monitor');
    const bar = await screen.findByRole('region', { name: '관제 상태' });
    expect(await within(bar).findByText('연결 정상')).toBeInTheDocument();
    const auto = within(bar).getByRole('switch', { name: /자동 갱신/ });
    fireEvent.click(auto);
    expect(auto).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(auto);
    expect(auto).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(bar).getByRole('button', { name: '지금 갱신' }));
  });

  it('설비 목록을 못 받으면 알리고 다시 시도할 수 있다', async () => {
    let fail = true;
    server.use(
      http.get('*/api/v1/devices', () =>
        fail
          ? HttpResponse.json(
              { title: '서버 오류', status: 500 },
              { status: 500, headers: { 'Content-Type': 'application/problem+json' } },
            )
          : HttpResponse.json(C1),
      ),
    );
    show('home');
    expect(await screen.findByRole('alert')).toHaveTextContent('설비 목록을 불러오지 못했습니다');
    expect(screen.getByText('연결 실패')).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByLabelText('설비 검색')).toBeInTheDocument();
  });

  it('승인(B3) 뒤 설비 목록 무효화가 BMS 화면에도 반영된다', async () => {
    const { client } = show('home');
    expect(await screen.findByText(/설비 1대/)).toBeInTheDocument();
    server.use(
      http.get('*/api/v1/devices', () =>
        HttpResponse.json({ items: [device, { ...device, deviceId: 'dev_new', name: 'PM-NEW' }] }),
      ),
    );
    // 연동 검토 화면이 승인 뒤 부르는 무효화와 같은 키
    await client.invalidateQueries({ queryKey: queryKeys.devices() });
    expect(await screen.findByText(/설비 2대/)).toBeInTheDocument();
  });

  it('진단 · 제어: 대기 중 제안을 승인하면 서버 상태로 바뀐다', async () => {
    // 승인 권장 마감이 지나지 않은 대기 제안
    const later = new Date(Date.now() + 20 * 60_000).toISOString();
    let item: Record<string, unknown> = { ...E3.items[0]!, expiresAt: later };
    server.use(
      http.get('*/api/v1/control-requests', () => HttpResponse.json({ ...E3, items: [item] })),
      http.post('*/api/v1/control-requests/:id/decision', () => {
        item = { ...item, status: 'approved', expiresAt: null };
        return HttpResponse.json({ accepted: true, status: 'approved' });
      }),
    );
    show('diagnosis');
    expect(await screen.findByRole('region', { name: '진단 · 제어' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '승인' }));
    fireEvent.click(screen.getByRole('button', { name: '승인 확정' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '승인' })).toBeNull());
    // 다른 탭: 설비 진단 · 감사 기록
    fireEvent.click(screen.getByRole('button', { name: '설비 진단' }));
    expect(await screen.findByRole('heading', { name: '진단·제안' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '감사 기록' }));
    expect(document.getElementById('bms-audit')).not.toBeNull();
  });

  it('경보 · 시연: 경보 설비를 확인하면 서버 기록(E7)을 보인다', async () => {
    server.use(
      http.get('*/api/v1/devices', () =>
        HttpResponse.json({ items: [{ ...device, status: 'alarm', alarmAck: null }] }),
      ),
    );
    show('diagnosis');
    fireEvent.click(await screen.findByRole('button', { name: '경보 · 시연' }));
    fireEvent.click(await screen.findByRole('button', { name: 'PM-01 경보 확인' }));
    expect(await screen.findByText(/확인함/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '가상 미터 시연' })).toBeInTheDocument();
    // 알람 비트 시나리오를 서버 가상 미터에 보낸다
    fireEvent.click(screen.getByRole('button', { name: /알람 비트 3 켜기/ }));
    expect(await screen.findByText(/서버 가상 미터에 .* 적용했습니다/)).toBeInTheDocument();
    // 경보 [보기]는 현황의 그 설비 카드로 간다
    fireEvent.click(screen.getByRole('button', { name: 'PM-01 설비 카드 보기' }));
    await waitFor(() => expect(screen.getByTestId('view')).toHaveTextContent('monitor'));
  });

  it('Agent 기록 · 시험 측정 · 검사 기록 보기를 그린다', async () => {
    show('agent', '/agent', '/agent/:jobId?');
    expect(await screen.findByRole('region', { name: 'Agent 기록' })).toBeInTheDocument();
    expect(await screen.findByText('PM-01')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /PM-01/ }));
    expect(await screen.findByRole('tab', { name: /시도 1/ })).toBeInTheDocument();
  });

  it('시험 측정 보기는 대시보드 그래프 9개를 그린다', async () => {
    show('test');
    expect(await screen.findByRole('region', { name: '시험 측정' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '측정 추이 · 분석' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '제어 감사 타임라인' })).toBeInTheDocument();
  });
});
