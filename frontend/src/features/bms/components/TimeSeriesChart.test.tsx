import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { TimeSeriesChart } from './TimeSeriesChart';
import { chartScale } from './chartScale';

// jsdom에는 ResizeObserver가 없다. 폭은 0으로 두고(그림은 그리지 않음) 접근성 구조만 본다
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const points = [
  { t: Date.UTC(2026, 10, 21, 5, 0, 0), v: 10 },
  { t: Date.UTC(2026, 10, 21, 5, 0, 10), v: null },
  { t: Date.UTC(2026, 10, 21, 5, 0, 20), v: 12.5 },
  { t: Date.UTC(2026, 10, 21, 5, 0, 30), v: 11 },
];

describe('추이 그래프 접근성', () => {
  it('짚은 값을 알리는 live 문장은 그림(role=img) 밖에 있고, 방향키로 값을 알린다', () => {
    render(<TimeSeriesChart points={points} label="순시 전력" unit="kW" />);
    const img = screen.getByRole('img');
    expect(img).toHaveAccessibleName(/순시 전력 추이: .*최저 10 kW, 최고 12.5 kW, 현재 11 kW/);
    const live = document.querySelector('[aria-live="polite"]');
    expect(live).not.toBeNull();
    expect(img.contains(live)).toBe(false);
    fireEvent.keyDown(img, { key: 'Home' });
    expect(live).toHaveTextContent('순시 전력 10 kW');
    fireEvent.keyDown(img, { key: 'ArrowRight' });
    expect(live).toHaveTextContent('순시 전력 12.5 kW');
    fireEvent.keyDown(img, { key: 'Escape' });
    expect(live).toHaveTextContent('');
  });

  it('"값 표로 보기"를 펼치면 값 표가 이름 있는 영역에 그려진다', () => {
    const { container } = render(<TimeSeriesChart points={points} label="순시 전력" unit="kW" />);
    expect(screen.queryByRole('table')).toBeNull();
    const details = container.querySelector('details')!;
    details.open = true;
    fireEvent(details, new Event('toggle'));
    const table = screen.getByRole('table');
    expect(table).toHaveTextContent('12.5');
    // 값 없는 지점(null)은 표에 넣지 않는다
    expect(screen.getAllByRole('row')).toHaveLength(1 + 3);
  });

  it('값이 두 개보다 적으면 그래프 대신 안내 문장을 보인다', () => {
    render(<TimeSeriesChart points={points.slice(0, 1)} label="순시 전력" unit="kW" />);
    expect(screen.getByText('추이 수집 중 (다음 수신 후 표시)')).toBeVisible();
  });
});

describe('그래프 축 계산', () => {
  it('값 범위를 깔끔한 눈금으로 감싸고 null에서 선을 끊는다', () => {
    const valid = points.filter((p): p is { t: number; v: number } => p.v !== null);
    const s = chartScale({
      points,
      valid,
      overlayValues: [],
      width: 600,
      height: 180,
      compact: false,
    });
    expect(s.yTicks[0]).toBeLessThanOrEqual(10);
    expect(s.yTicks.at(-1)).toBeGreaterThanOrEqual(12.5);
    expect(s.xTicks).toHaveLength(5);
    expect(s.linePath.match(/M/g)).toHaveLength(2);
  });
});
