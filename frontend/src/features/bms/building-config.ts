import type { FloorConfig } from './types';

// 건물 층 구성 (데이터 기반). 3D·2D·층 목록이 모두 이 배열을 그대로 쓴다.
// 지하 1층 · 지상 1~5층. level: 지하는 음수.
// 2F~4F는 같은 사무층 평면(floor-layouts.ts의 OFFICE 템플릿)을 반복한다.
// 층을 줄이며 없어진 층의 건물 필수 설비는 옮겼다:
//   지하 2층(펌프·기계실 동력·주차장 급배기) → 지하 1층, 옥상(냉각탑·외조기·배기팬·옥상 동력반) → 5층.

const OFFICE_FLOORS: FloorConfig[] = Array.from({ length: 4 }, (_, i) => {
  const n = i + 2;
  const usage =
    n === 4
      ? '사무 공간 · 전산실 설비'
      : n === 5
        ? '사무 공간 · 기계실 · 옥상 설비(냉각탑 · 외조기 · 배기)'
        : '사무 공간';
  return { id: `${n}F`, level: n, label: `${n}층`, usage, kind: 'office' };
});

export const BUILDING_FLOORS: readonly FloorConfig[] = [
  {
    id: 'B1',
    level: -1,
    label: '지하 1층',
    usage: '전기실 · UPS · 비상발전기 · 기계실 · 펌프실 · 공조 · 주차장 환기',
    kind: 'basement',
  },
  { id: '1F', level: 1, label: '1층', usage: '로비 · 상업시설 · 관리실 · 방재실', kind: 'ground' },
  ...OFFICE_FLOORS,
];

/** 짧은 층 표기 (3D 이름표 등 좁은 곳): B1, 1F, 5F */
export function shortFloorLabel(floor: FloorConfig): string {
  return floor.id;
}

/** 화면 위쪽이 고층이 되도록 내림차순 정렬 */
export function floorsTopDown(floors: readonly FloorConfig[] = BUILDING_FLOORS): FloorConfig[] {
  return [...floors].sort((a, b) => b.level - a.level);
}
