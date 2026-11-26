import { BUILDING_FLOORS } from './building-config';
import type { FloorLayout, FloorRoom } from './types';

// 층 평면 도면(방 · 벽 · 전기 샤프트). 실제 도면이 아니며, 구역 경계는 화면 표현을 위해 정한 값이다.
// 좌표는 0~100. x: 평면의 가로(입체 보기에서 오른쪽 아래 방향), y: 세로(왼쪽 아래 방향).
// 실제 도면이 생기면 이 파일만 고친다. 설비 자리는 여기 두지 않는다 — 저장된 위치(C6 · C1 location)가 먼저고,
// 없으면 아래 placeDevices가 빈 자리에 결정적으로 놓는다.
// 2F~4F는 OFFICE 템플릿 하나를 반복한다(5F는 옥상 설비 공간이 있어 따로 둔다).

/** 수직 샤프트 위치 (모든 층 공통). 3D에서 전력 간선·공조 덕트를 이 자리에 세로로 그린다. */
export const SHAFTS = {
  /** 전기 샤프트(EPS): 층 분전반으로 가는 수직 간선 */
  power: { x: 50, y: 6 },
  /** 공조 덕트 샤프트 */
  duct: { x: 50, y: 94 },
} as const;

const OFFICE_ROOMS: readonly FloorRoom[] = [
  { name: '서측 사무 공간', x: 0, y: 0, w: 40, h: 100 },
  { name: '전기실(EPS)', x: 40, y: 0, w: 20, h: 30, kind: 'core' },
  { name: '코어', x: 40, y: 30, w: 20, h: 40, kind: 'core' },
  { name: '공조실', x: 40, y: 70, w: 20, h: 30 },
  { name: '동측 사무 공간', x: 60, y: 0, w: 40, h: 100 },
];

const OFFICE_LAYOUTS: Record<string, FloorLayout> = Object.fromEntries(
  BUILDING_FLOORS.filter((f) => f.kind === 'office').map((f) => [
    f.id,
    { rooms: OFFICE_ROOMS, riser: SHAFTS.power },
  ]),
);

export const FLOOR_LAYOUTS: Readonly<Record<string, FloorLayout>> = {
  // B1: 전기실 · UPS · 발전기 · 공조 · 기계실 · 주차장
  B1: {
    rooms: [
      { name: '전기실 · 수배전', x: 0, y: 0, w: 34, h: 52 },
      { name: 'UPS실', x: 0, y: 52, w: 17, h: 48 },
      { name: '비상발전기실', x: 17, y: 52, w: 17, h: 48 },
      { name: '코어', x: 34, y: 36, w: 14, h: 28, kind: 'core' },
      { name: '공조·환기 기계실', x: 48, y: 0, w: 26, h: 50, labelPosition: { x: 74, y: 36 } },
      { name: '기계실 · 펌프실', x: 48, y: 50, w: 26, h: 50, labelPosition: { x: 59, y: 100 } },
      { name: '주차장 · 팬룸', x: 74, y: 0, w: 26, h: 100 },
    ],
    // 수배전반에서 위층으로 올라가는 주 간선이 시작한다
    riser: { x: 30, y: 6 },
  },
  // 1F: 로비 · 상업 · 관리 · 방재
  '1F': {
    rooms: [
      { name: '로비', x: 0, y: 0, w: 40, h: 100 },
      { name: '코어', x: 40, y: 34, w: 18, h: 32, kind: 'core' },
      { name: '상업시설', x: 58, y: 0, w: 42, h: 55 },
      { name: '관리실', x: 58, y: 55, w: 21, h: 45 },
      { name: '방재실', x: 79, y: 55, w: 21, h: 45 },
    ],
    riser: { x: 49, y: 40 },
  },
  ...OFFICE_LAYOUTS,
  // 5F(최상층): 사무 공간 + 기계실 · 냉각탑 · 옥상 동력반 (사무층 템플릿 대신)
  '5F': {
    rooms: [
      { name: '사무 공간', x: 0, y: 0, w: 40, h: 100 },
      { name: '전기실(EPS)', x: 40, y: 0, w: 20, h: 30, kind: 'core' },
      { name: '코어', x: 40, y: 30, w: 20, h: 40, kind: 'core' },
      { name: '옥상 설비 공간', x: 40, y: 70, w: 20, h: 30 },
      { name: '기계실 · 냉각탑', x: 60, y: 0, w: 40, h: 50 },
      { name: '옥상 동력반 · 외조기', x: 60, y: 50, w: 40, h: 50 },
    ],
    riser: SHAFTS.power,
  },
};

/* ---------- 좌표가 없는 설비 자동 배치 ---------- */

/** 평면 좌표(0~100) */
export type PlanSpot = { x: number; y: number };

/**
 * 자동 배치 후보 자리. 평면 전체에 고르게 퍼지도록
 * 순서를 정했다. 앞 자리부터 쓴다.
 */
const AUTO_SLOTS: readonly PlanSpot[] = [
  { x: 50, y: 16 },
  { x: 14, y: 84 },
  { x: 86, y: 84 },
  { x: 14, y: 16 },
  { x: 86, y: 16 },
  { x: 50, y: 84 },
  { x: 32, y: 50 },
  { x: 68, y: 50 },
  { x: 32, y: 16 },
  { x: 68, y: 84 },
  { x: 68, y: 16 },
  { x: 32, y: 84 },
  { x: 14, y: 50 },
  { x: 86, y: 50 },
  { x: 50, y: 50 },
  { x: 23, y: 33 },
  { x: 77, y: 67 },
  { x: 77, y: 33 },
  { x: 23, y: 67 },
];

/** 이미 놓인 설비와 이 거리보다 가까운 자리는 쓰지 않는다(핀이 겹치지 않게) */
const MIN_GAP = 10;

/** 설비 ID 해시(FNV-1a 32비트). 자동 배치 순서를 정할 때만 쓴다 */
function deviceIdHash(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function inCore(layout: FloorLayout | undefined, p: PlanSpot): boolean {
  return (layout?.rooms ?? []).some(
    (r) => r.kind === 'core' && p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h,
  );
}

/**
 * 한 층 설비들의 평면 좌표. 우선순위:
 * 1. locate(id) — 서버가 준 위치(C1 `location`, savedSpot) · 방금 지정한 위치
 * 2. 그 층의 빈 자리 — 설비 ID 해시 순서로 결정적으로 배치(같은 설비 목록이면 늘 같은 자리)
 * 빈 자리가 모자라면 그 설비는 결과에 넣지 않는다("배치 정보가 없는 설비"로 따로 보인다).
 */
/**
 * 서버에 저장된 위치(계약 C1 location, x · y는 0~1 비율) → 평면 좌표(0~100).
 * 위치가 없거나 다른 층 위치면 null(자동 배치로 넘긴다).
 */
export function savedSpot(
  device: { position?: { floor: string; x: number; y: number } | null } | undefined,
  floorId: string,
): PlanSpot | null {
  const p = device?.position;
  if (!p || p.floor !== floorId) return null;
  return { x: Math.round(p.x * 1000) / 10, y: Math.round(p.y * 1000) / 10 };
}

export function placeDevices(
  layout: FloorLayout | undefined,
  deviceIds: readonly string[],
  locate?: (deviceId: string) => PlanSpot | null | undefined,
): Map<string, PlanSpot> {
  const out = new Map<string, PlanSpot>();
  const rest: string[] = [];
  for (const id of deviceIds) {
    const p = locate?.(id);
    if (p) out.set(id, p);
    else rest.push(id);
  }
  const taken = [...out.values()];
  const free = AUTO_SLOTS.filter(
    (s) => !inCore(layout, s) && taken.every((t) => Math.hypot(t.x - s.x, t.y - s.y) >= MIN_GAP),
  );
  const ordered = [...new Set(rest)].sort(
    (a, b) => deviceIdHash(a) - deviceIdHash(b) || a.localeCompare(b),
  );
  ordered.forEach((id, i) => {
    const spot = free[i];
    if (spot) out.set(id, spot);
  });
  return out;
}
