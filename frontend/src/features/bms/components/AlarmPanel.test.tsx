import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import type { AlarmItem } from '../dashboard-types';
import { AlarmPanel } from './AlarmPanel';

const alarm: AlarmItem = {
  deviceId: 'dev_1',
  deviceName: 'PM-01',
  floorId: '1F',
  location: '전기실',
  status: 'warning',
  firstSeenAt: '2026-11-21T05:00:00Z',
  acknowledged: false,
  ack: null,
};

/** 부모처럼 확인이 성공하면 그 경보를 확인함으로 바꾼다 */
function Harness({ fail = false }: { fail?: boolean }) {
  const [alarms, setAlarms] = useState<AlarmItem[]>([alarm]);
  return (
    <AlarmPanel
      alarms={alarms}
      floors={[]}
      onFocusDevice={vi.fn()}
      onAcknowledge={async (id) => {
        await Promise.resolve();
        if (fail) throw new ApiError({ kind: 'http', status: 503 });
        setAlarms((prev) =>
          prev.map((a) => (a.deviceId === id ? { ...a, acknowledged: true } : a)),
        );
      }}
    />
  );
}

describe('경보 확인 뒤 포커스', () => {
  it('확인하면 같은 줄의 "보기" 버튼으로 옮긴다', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'PM-01 경보 확인' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'PM-01 설비 카드 보기' })).toHaveFocus(),
    );
    expect(screen.getByText('확인함')).toBeVisible();
  });

  it('실패하면 다시 켜진 "확인" 버튼으로 옮기고 오류를 보인다', async () => {
    render(<Harness fail />);
    fireEvent.click(screen.getByRole('button', { name: 'PM-01 경보 확인' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'PM-01 경보 확인' })).toHaveFocus(),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('경보 확인을 저장하지 못했습니다');
  });

  it('경보 개수는 live 영역으로 알리지 않는다(대시보드 한 곳에서만 알림)', () => {
    const { container } = render(<Harness />);
    expect(container.querySelector('[aria-live], [role="status"]')).toBeNull();
  });
});
