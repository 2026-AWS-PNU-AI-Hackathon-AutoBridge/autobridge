import type { Point } from '@/types/api';

/** Modbus 쓰기 함수 코드(코일 · 레지스터 쓰기). 이 코드의 포인트는 측정값이 아니라 명령이다 */
const WRITE_FC = new Set([5, 6, 15, 16]);

export type PointSummary = {
  /** 읽기(측정) 포인트 이름 */
  reads: string[];
  /** 쓰기(명령) 포인트 이름. 예: ALL DATA RESET */
  writes: string[];
};

/**
 * 승인된 포인트를 읽기와 쓰기 명령으로 나눈다. 작업 포인트(A5 include=points)가 있으면 함수 코드로 나누고,
 * 없으면(이름만 아는 초안) 모두 읽기로 둔다.
 */
export function summarizePoints(points: readonly Point[] | undefined, labels: readonly string[]) {
  if (!points?.length) return { reads: [...labels], writes: [] } satisfies PointSummary;
  const reads: string[] = [];
  const writes: string[] = [];
  for (const p of points) (WRITE_FC.has(p.source.fc) ? writes : reads).push(p.labelKo);
  return { reads, writes } satisfies PointSummary;
}

/** 요약 줄에 바로 보일 포인트 수. 나머지는 접어 둔다 */
export const SHOWN_POINTS = 5;
