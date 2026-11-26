import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { DeviceExplorer } from './WorkspacePanels';
import type { DeviceSummary } from '../types';

const devices: DeviceSummary[] = [
  {
    id: 'meter-1',
    name: '전력미터',
    kind: 'power-meter',
    floorId: '1F',
    location: '전기실',
    status: 'normal',
  },
  {
    id: 'meter-2',
    name: '분전반 미터',
    kind: 'power-meter',
    floorId: '2F',
    location: '기계실',
    status: 'warning',
  },
];
describe('설비 탐색', () => {
  it('검색과 상태 필터를 함께 걸고, 목록 · 카드 어느 쪽에서든 고른 설비를 연다', () => {
    const select = vi.fn();
    render(
      <MemoryRouter>
        <DeviceExplorer devices={devices} onSelect={select} />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('설비 검색'), { target: { value: '2F' } });
    fireEvent.change(screen.getByLabelText('설비 상태'), { target: { value: 'normal' } });
    expect(screen.getByText('검색 조건에 맞는 설비가 없습니다.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '필터 초기화' }));
    expect(screen.getByRole('status')).toHaveTextContent('2대 중 2대 표시');
    fireEvent.change(screen.getByLabelText('설비 상태'), { target: { value: 'warning' } });
    fireEvent.click(screen.getByRole('button', { name: '카드' }));
    expect(screen.getByRole('button', { name: '카드' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /분전반 미터/ }));
    expect(select).toHaveBeenCalledWith('meter-2');
    expect(screen.queryByText('meter-1')).not.toBeInTheDocument();
  });
});
