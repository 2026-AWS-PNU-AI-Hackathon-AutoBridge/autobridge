import { describe, expect, it } from 'vitest';
import { FLOOR_LAYOUTS, placeDevices } from './floor-layouts';

const layout = FLOOR_LAYOUTS['3F'];

describe('placeDevices — 좌표가 없는 설비 자동 배치', () => {
  it('dev_* 설비는 빈 자리에 놓이고, 입력 순서와 관계없이 늘 같은 자리다', () => {
    const ids = ['dev_01JD3S1A', 'dev_01JD3S1B', 'dev_01JD3S1C'];
    const a = placeDevices(layout, ids);
    const b = placeDevices(layout, [...ids].reverse());
    expect(a.size).toBe(3);
    for (const id of ids) expect(b.get(id)).toEqual(a.get(id));
    // 서로 다른 자리
    expect(new Set([...a.values()].map((p) => `${p.x},${p.y}`)).size).toBe(3);
  });

  it('저장된 위치와 겹치지 않고 코어(계단 · 승강기)에는 놓지 않는다', () => {
    const saved: Record<string, { x: number; y: number }> = {
      dev_a: { x: 50, y: 16 },
      dev_b: { x: 14, y: 84 },
    };
    const spots = placeDevices(layout, ['dev_a', 'dev_b', 'dev_x', 'dev_y'], (id) => saved[id]);
    const cores = layout.rooms.filter((r) => r.kind === 'core');
    for (const id of ['dev_x', 'dev_y']) {
      const p = spots.get(id)!;
      for (const f of Object.values(saved))
        expect(Math.hypot(f.x - p.x, f.y - p.y)).toBeGreaterThanOrEqual(10);
      for (const r of cores)
        expect(p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h).toBe(false);
    }
  });

  it('서버 위치(locate)가 있으면 그것을 가장 먼저 쓴다', () => {
    const spots = placeDevices(layout, ['dev_w', 'dev_z'], (id) =>
      id === 'dev_w' ? { x: 3, y: 4 } : id === 'dev_z' ? { x: 70, y: 70 } : null,
    );
    expect(spots.get('dev_w')).toEqual({ x: 3, y: 4 });
    expect(spots.get('dev_z')).toEqual({ x: 70, y: 70 });
  });

  it('빈 자리가 모자라면 남는 설비는 배치하지 않는다(배치 정보 없음으로 표시)', () => {
    const ids = Array.from({ length: 40 }, (_, i) => `dev_${i}`);
    const spots = placeDevices(layout, ids);
    expect(spots.size).toBeLessThan(40);
    expect(spots.size).toBeGreaterThan(10);
  });
});
