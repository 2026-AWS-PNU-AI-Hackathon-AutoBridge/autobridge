// 시연 빠른 시나리오의 대상 미터. 설비 목록(C1)에서 온라인 전력미터를 골라 층별로 나눠 맡긴다.

import { BUILDING_FLOORS } from '../building-config';
import type { DeviceSummary } from '../types';

/** 층 순서: 건물 구성(지하 → 고층), 모르는 층은 뒤에 이름순 */
function floorRank(floorId: string): number {
  const f = BUILDING_FLOORS.find((x) => x.id === floorId);
  return f ? f.level : Number.MAX_SAFE_INTEGER;
}

/**
 * 시나리오 count개의 대상 설비 ID. 온라인(통신 끊김이 아닌) 전력미터를 층마다 한 대씩 돌아가며 고른다
 * (낮은 층부터 층마다 첫 미터 → 다시 낮은 층의 둘째 미터 …). 미터가 시나리오보다 적으면 처음부터 다시 쓴다. 없으면 null.
 */
export function scenarioTargets(
  count: number,
  devices: readonly DeviceSummary[],
): (string | null)[] {
  const meters = devices.filter((d) => d.kind === 'power-meter' && d.status !== 'offline');
  const floors = [...new Set(meters.map((d) => d.floorId))].sort(
    (a, b) => floorRank(a) - floorRank(b) || a.localeCompare(b),
  );
  const byFloor = floors.map((f) =>
    meters.filter((d) => d.floorId === f).sort((a, b) => a.id.localeCompare(b.id)),
  );
  const order: string[] = [];
  for (let i = 0; byFloor.some((list) => i < list.length); i++)
    for (const list of byFloor) {
      const device = list[i];
      if (device) order.push(device.id);
    }
  return Array.from({ length: count }, (_, i) => order[i % order.length] ?? null);
}
