// 위치 지정 도면의 좌표 계산. 평면 좌표는 BMS FloorPlan과 같은 0~100(가로 x · 세로 y)이고,
// 도면 그림(SVG 760×500)은 그 평면을 비스듬히 본 모습이다.

export const MAP_WIDTH = 760;
export const MAP_HEIGHT = 500;
const FLOOR_ORIGIN = { x: 366, y: 81 };
const FLOOR_X_AXIS = { x: 310, y: 177 };
const FLOOR_Y_AXIS = { x: -284, y: 164 };

/** 키보드로 핀을 놓을 때(Enter · Space) 쓰는 가운데 위치 */
export const CENTER = { x: 50, y: 50 } as const;

function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, value));
}

/** 0~100 평면 좌표를 도면 위 위치(%)로 투영한다 */
export function positionStyle(x: number, y: number) {
  const screenX = FLOOR_ORIGIN.x + (FLOOR_X_AXIS.x * x + FLOOR_Y_AXIS.x * y) / 100;
  const screenY = FLOOR_ORIGIN.y + (FLOOR_X_AXIS.y * x + FLOOR_Y_AXIS.y * y) / 100;
  return { left: `${(screenX / MAP_WIDTH) * 100}%`, top: `${(screenY / MAP_HEIGHT) * 100}%` };
}

/** 누른 도면 위치(SVG 좌표)를 0~100 평면 좌표로 되돌린다 */
export function floorPosition(screenX: number, screenY: number) {
  const dx = screenX - FLOOR_ORIGIN.x;
  const dy = screenY - FLOOR_ORIGIN.y;
  const determinant = FLOOR_X_AXIS.x * FLOOR_Y_AXIS.y - FLOOR_Y_AXIS.x * FLOOR_X_AXIS.y;
  return {
    x: clamp(((dx * FLOOR_Y_AXIS.y - FLOOR_Y_AXIS.x * dy) / determinant) * 100),
    y: clamp(((FLOOR_X_AXIS.x * dy - dx * FLOOR_X_AXIS.y) / determinant) * 100),
  };
}

/** 방향키 한 번에 옮기는 거리. Shift를 누르면 크게 옮긴다. 핀은 도면 가장자리(5~95) 안에 둔다 */
export function movedBy(
  key: string,
  shift: boolean,
  from: { x: number; y: number },
): { x: number; y: number } | null {
  const step = shift ? 5 : 2;
  const delta: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  };
  const d = delta[key];
  if (!d) return null;
  return { x: clamp(from.x + d[0], 5, 95), y: clamp(from.y + d[1], 5, 95) };
}

/** 도면의 방 이름과 대표 위치(평면 좌표). 핀 위치를 말로 알릴 때 가장 가까운 방을 고른다 */
const ROOMS: readonly { name: string; x: number; y: number }[] = [
  { name: '서측 사무 공간', x: 25, y: 50 },
  { name: '전기실(EPS)', x: 62, y: 8 },
  { name: '코어', x: 64, y: 38 },
  { name: '공조실', x: 72, y: 80 },
  { name: '동측 사무 공간', x: 92, y: 40 },
];

/** 핀 위치를 말로: "가로 48 · 세로 21, 코어 근처" */
export function describePosition(x: number, y: number): string {
  const near = ROOMS.reduce((best, room) =>
    Math.hypot(room.x - x, room.y - y) < Math.hypot(best.x - x, best.y - y) ? room : best,
  );
  return `가로 ${Math.round(x)} · 세로 ${Math.round(y)}, ${near.name} 근처`;
}
