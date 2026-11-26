import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BUILDING_FLOORS } from '../building-config';
import { FLOOR_LAYOUTS } from '../floor-layouts';
import type { DeviceWithReading } from '../types';
import { FloorPlan } from './FloorPlan';

const floor = BUILDING_FLOORS.find((f) => f.id === '3F')!;

function meter(id: string, name: string): DeviceWithReading {
  return {
    id,
    name,
    kind: 'power-meter',
    floorId: '3F',
    location: 'LS ELECTRIC GIMAC1000',
    status: 'normal',
    reading: null,
  };
}

describe('FloorPlan', () => {
  it('좌표가 없는 실제 dev_* 설비도 핀으로 놓는다', () => {
    const { container } = render(
      <FloorPlan
        floor={floor}
        layout={FLOOR_LAYOUTS['3F']}
        items={[meter('dev_01A', 'PM-01'), meter('dev_01B', 'PM-02')]}
      />,
    );
    expect(container.querySelectorAll('a[data-placement-x]')).toHaveLength(2);
    expect(screen.queryByText(/배치 정보가 없는 설비/)).toBeNull();
    // 값을 받기 전에는 지어내지 않고 "수신 대기"
    expect(screen.getByRole('link', { name: /PM-01.*수신 대기/ })).toBeInTheDocument();
  });

  it('설비 목록(C1)에 아직 없는 새 설비는 "등록 중" 자리만 표시한다', () => {
    const { container } = render(
      <FloorPlan
        floor={floor}
        layout={FLOOR_LAYOUTS['3F']}
        items={[meter('dev_01A', 'PM-01')]}
        newPlacement={{ deviceId: 'dev_new', floorId: '3F', x: 40, y: 60, deviceName: '새 미터' }}
      />,
    );
    const pin = container.querySelector('[data-registering="true"]');
    expect(pin).not.toBeNull();
    expect(pin).toHaveAttribute('data-placement-x', '40');
    expect(pin).toHaveTextContent('등록 중');
    expect(pin).toHaveTextContent('New');
    expect(screen.getByRole('img', { name: /새 미터, 등록 중/ })).toBeInTheDocument();
  });

  it('새 설비가 C1에 나타나면 그 설비 핀을 지정한 자리에 그린다', () => {
    const { container } = render(
      <FloorPlan
        floor={floor}
        layout={FLOOR_LAYOUTS['3F']}
        items={[meter('dev_new', '새 미터')]}
        newPlacement={{ deviceId: 'dev_new', floorId: '3F', x: 40, y: 60 }}
      />,
    );
    expect(container.querySelector('[data-registering]')).toBeNull();
    expect(
      container.querySelector('a[data-placement-x="40"][data-placement-y="60"]'),
    ).not.toBeNull();
  });
});
