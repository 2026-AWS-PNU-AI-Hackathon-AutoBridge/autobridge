import type { DeviceStatus } from '../types';

export const STATUS_LABEL: Record<DeviceStatus, string> = {
  normal: '정상',
  warning: '경보',
  offline: '통신 끊김',
  fault: '값 이상',
};

/**
 * 화면 표시 순서. 색만으로 구분하지 않도록 bms.module.css에서
 * 상태마다 모양도 다르게 그린다: 정상 ● / 경보 ▲ / 통신 끊김 ○ / 값 이상 ◆
 */
export const STATUS_ORDER: readonly DeviceStatus[] = ['normal', 'warning', 'offline', 'fault'];

/** 심각도 순서. 층 요약 상태는 가장 심각한 값을 따른다. */
const SEVERITY: Record<DeviceStatus, number> = { normal: 0, offline: 1, warning: 2, fault: 3 };

export function worstStatus(statuses: readonly DeviceStatus[]): DeviceStatus | null {
  if (statuses.length === 0) return null;
  return statuses.reduce((a, b) => (SEVERITY[b] > SEVERITY[a] ? b : a));
}

export function countByStatus(statuses: readonly DeviceStatus[]): Record<DeviceStatus, number> {
  const counts: Record<DeviceStatus, number> = { normal: 0, warning: 0, offline: 0, fault: 0 };
  for (const s of statuses) counts[s] += 1;
  return counts;
}
