// 수신 신선도. 마지막 수신이 5초를 넘으면 "지연", 15초를 넘으면 "끊김".
// 설비 상태(C1의 정상·경보·값 이상)와는 따로 본다. 경보 설비도 값이 늦게 올 수 있다.

const DELAYED_AFTER_MS = 5_000;
const OFFLINE_AFTER_MS = 15_000;

export type Freshness = 'live' | 'delayed' | 'stale' | 'unknown';

export const FRESHNESS_LABEL: Record<Freshness, string> = {
  live: '실시간',
  delayed: '수신 지연',
  stale: '수신 끊김',
  unknown: '수신 기록 없음',
};

/** now가 0이면(첫 렌더) 아직 시각을 모르므로 unknown */
export function freshnessOf(
  measuredAt: string | null | undefined,
  now: number,
): { state: Freshness; ageMs: number | null } {
  if (!measuredAt || now <= 0) return { state: 'unknown', ageMs: null };
  const t = Date.parse(measuredAt);
  if (!Number.isFinite(t)) return { state: 'unknown', ageMs: null };
  const age = Math.max(0, now - t);
  if (age > OFFLINE_AFTER_MS) return { state: 'stale', ageMs: age };
  if (age > DELAYED_AFTER_MS) return { state: 'delayed', ageMs: age };
  return { state: 'live', ageMs: age };
}

/** "3초 전", "2분 전", "1시간 전" */
export function formatAge(ageMs: number): string {
  const s = Math.round(ageMs / 1000);
  if (s < 60) return `${s}초 전`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분 전`;
  return `${Math.floor(m / 60)}시간 전`;
}
