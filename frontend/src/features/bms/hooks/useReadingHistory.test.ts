import { act, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import { server } from '@tests/msw/server';
import { renderHookWithClient } from '@tests/bms/render';
import type { DeviceSummary, DeviceWithReading } from '../types';
import { useDeviceDetail } from './useDeviceDetail';
import { useReadingHistory } from './useReadingHistory';

const C3 = examples.public.C3.response;
const meter: DeviceSummary = {
  id: 'dev_1',
  name: 'PM-01',
  kind: 'power-meter',
  floorId: '3F',
  location: '',
  status: 'normal',
};

function detail() {
  return renderHookWithClient(() => {
    const history = useReadingHistory();
    const d = useDeviceDetail([meter], history);
    return { history, d };
  });
}

describe('설비 상세 그래프는 최근 30분 기록(C3)으로 먼저 채운다', () => {
  it('C3에 volt · curr · power_kw · energy_kwh 30m를 묻고 시각별로 합친 뒤, C2 값을 뒤에 잇는다', async () => {
    const asked: string[] = [];
    server.use(
      http.get('*/api/v1/devices/:id/history', ({ request }) => {
        const q = new URL(request.url).searchParams;
        asked.push(`${q.get('point')}/${q.get('range')}`);
        return HttpResponse.json({ ...C3, point: q.get('point') });
      }),
      http.get('*/api/v1/devices/:id/points', () => new HttpResponse(null, { status: 503 })),
    );
    const { result } = detail();
    act(() => result.current.d.open('dev_1'));
    await waitFor(() => expect(result.current.d.samples).toHaveLength(3));
    expect(asked.sort()).toEqual(['curr/30m', 'energy_kwh/30m', 'power_kw/30m', 'volt/30m']);
    expect(result.current.d.samples[0]).toEqual({
      t: 1763701371000,
      reading: {
        kind: 'power-meter',
        voltageV: 220.8,
        currentA: 220.8,
        powerKw: 220.8,
        energyKwh: 220.8,
        measuredAt: new Date(1763701371000).toISOString(),
      },
    });
    // C2가 실패하면 "수신 실패"를 알리고 C3 기록만 둔다
    await waitFor(() => expect(result.current.d.live.error).toBeTruthy());
    const item = { ...meter, reading: null } as DeviceWithReading;
    act(() => result.current.history.record([item], new Date(Date.now()).toISOString(), 'device'));
    expect(result.current.d.samples).toHaveLength(4);
  });

  it('C3를 못 받으면 연 뒤 받은 C2 값만 쌓는다', async () => {
    server.use(
      http.get('*/api/v1/devices/:id/history', () => new HttpResponse(null, { status: 500 })),
    );
    const { result } = detail();
    act(() => result.current.d.open('dev_1'));
    await waitFor(() => expect(result.current.d.live.lastSuccessAt).not.toBeNull());
    expect(result.current.d.samples).toHaveLength(1);
    expect(result.current.d.samples[0]?.reading?.voltageV).toEqual(expect.any(Number));
    // 멈추면 그 설비의 주기 조회를 끄고, 닫으면 상세가 사라진다
    act(() => result.current.d.togglePause());
    expect(result.current.d.paused).toBe(true);
    act(() => result.current.d.close());
    expect(result.current.d.device).toBeNull();
  });
});
