import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BUILDING_FLOORS } from '../building-config';
import Building3D from './Building3D';

// jsdom에는 WebGL이 없다. 캔버스는 브라우저처럼 대체 내용(fallback)만 그리게 바꾸고, 장면(children)은 그리지 않는다
vi.mock('@react-three/fiber', () => ({
  Canvas: ({
    fallback,
    role,
    'aria-label': label,
  }: {
    fallback?: ReactNode;
    role?: string;
    'aria-label'?: string;
  }) => (
    <canvas role={role} aria-label={label}>
      {fallback}
    </canvas>
  ),
  useFrame: () => undefined,
  useThree: () => ({}),
}));
vi.mock('@react-three/drei', () => ({ Edges: () => null, OrbitControls: () => null }));

describe('3D 건물 캔버스', () => {
  beforeAll(() => {
    // jsdom에는 matchMedia가 없다(움직임 줄이기 설정을 읽는다)
    window.matchMedia ??= ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  });

  it('캔버스 안 대체 내용에는 Tab으로 닿는 요소가 없고, 캔버스는 이름 있는 그림이다', () => {
    const { container } = render(
      <Building3D
        floors={BUILDING_FLOORS}
        devices={[]}
        selectedFloorId={null}
        onSelectFloor={vi.fn()}
      />,
    );
    const canvas = screen.getByRole('img');
    expect(canvas.tagName).toBe('CANVAS');
    expect(canvas).toHaveAccessibleName(/층 건물 3D 모형/);
    expect(
      container.querySelectorAll('canvas button, canvas a, canvas [tabindex], canvas input'),
    ).toHaveLength(0);
  });
});
