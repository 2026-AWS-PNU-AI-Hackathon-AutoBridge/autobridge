// 아이소메트릭 투영 공용 함수. FloorPlan(층 평면)과 BuildingIsometric(건물)이 함께 쓴다.
// 3D 라이브러리 없이 평면 좌표를 SVG 좌표로 바꾼다.

export type Pt = [number, number];

export const COS30 = Math.cos(Math.PI / 6);
export const SIN30 = 0.5;

/** 평면 좌표(x, y)와 높이 z → SVG 좌표. z가 클수록 위로 올라간다. */
export function isoPoint(x: number, y: number, z = 0): Pt {
  return [(x - y) * COS30, (x + y) * SIN30 - z];
}

export function points(list: readonly Pt[]): string {
  return list.map(([px, py]) => `${px.toFixed(2)},${py.toFixed(2)}`).join(' ');
}

export type ViewBox = { minX: number; minY: number; width: number; height: number };

export function viewBoxAttr(box: ViewBox): string {
  return `${box.minX} ${box.minY} ${box.width} ${box.height}`;
}

/** SVG 좌표 → 겹침 레이어의 % 위치 */
export function toPercent([px, py]: Pt, box: ViewBox): { left: number; top: number } {
  return { left: ((px - box.minX) / box.width) * 100, top: ((py - box.minY) / box.height) * 100 };
}
