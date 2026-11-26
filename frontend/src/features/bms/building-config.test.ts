import { describe, expect, it } from 'vitest';
import { BUILDING_FLOORS } from './building-config';
import { FLOOR_LAYOUTS } from './floor-layouts';
import { equipmentOf } from './equipment';

describe('six-floor BMS configuration', () => {
  it('has a floor layout for every floor B1 and 1F–5F', () => {
    expect(BUILDING_FLOORS.map((floor) => floor.id)).toEqual(['B1', '1F', '2F', '3F', '4F', '5F']);
    expect(Object.keys(FLOOR_LAYOUTS).sort()).toEqual(BUILDING_FLOORS.map((f) => f.id).sort());
  });

  it('keeps rooms and the riser inside the floor plan (0–100)', () => {
    for (const floor of BUILDING_FLOORS) {
      const layout = FLOOR_LAYOUTS[floor.id];
      for (const r of layout.rooms) {
        expect(r.x, r.name).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w, r.name).toBeLessThanOrEqual(100);
        expect(r.y, r.name).toBeGreaterThanOrEqual(0);
        expect(r.y + r.h, r.name).toBeLessThanOrEqual(100);
      }
      expect(layout.riser, floor.id).toBeDefined();
    }
  });

  it('picks the equipment icon by kind (no per-ID presets)', () => {
    expect(equipmentOf({ id: 'dev_01JD3S1A2B3C4D5E6F7G8H9J0K', kind: 'power-meter' })).toBe(
      'electric',
    );
  });
});
