// 등록부 "확인할 버전": F2(GET /registry/{profileId})가 주는 버전 메타를 한 줄로 보여 준다.

import type { Schema } from '@/types/api';

type Version = Schema<'ProfileDetail'>['versions'][number];

/** 고른 버전. 목록에 없으면(처음 열 때 기본값 1 등) 가장 최근 버전 */
export function pickVersion(versions: readonly Version[], selected: number): Version | null {
  if (versions.length === 0) return null;
  return (
    versions.find((v) => v.version === selected) ??
    [...versions].sort((a, b) => b.version - a.version)[0] ??
    null
  );
}

const REASON: Record<string, string> = { approved: '승인 완료' };

/** "v2 · 만든 날 2026. 11. 21. 오후 2:01 · 작성 admin · 이유 승인 완료 · 포인트 24개" */
export function versionSummary(v: Version): string {
  const at = Date.parse(v.createdAt);
  const made = Number.isFinite(at) ? new Date(at).toLocaleString('ko-KR') : v.createdAt;
  return [
    `v${v.version}`,
    `만든 날 ${made}`,
    `작성 ${v.createdBy}`,
    `이유 ${REASON[v.reason] ?? v.reason}`,
    `포인트 ${v.pointsCount}개`,
  ].join(' · ');
}
