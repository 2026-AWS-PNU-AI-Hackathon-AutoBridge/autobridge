import type { Job, Point, Schema } from '@/types/api';

/** 검토 화면 탭. 주소 ?tab=<번호>로 고른다 */
export const TABS = ['매핑 표', '산출물 미리보기', '연동 설정서', '현장 확인 항목'] as const;

/** 주소의 탭 번호가 이상하면(?tab=abc, ?tab=9) 첫 탭으로 */
export function tabIndex(value: string | null): number {
  const asked = Number(value ?? 0);
  return Number.isInteger(asked) && asked >= 0 && asked < TABS.length ? asked : 0;
}

/** 매핑 표 필터(주소 ?filter=) */
export const FILTERS = [
  ['all', '전체'],
  ['review', '확인 필요'],
  ['requested', '요청'],
  ['recommended', '추천'],
  ['unclassified', '미분류'],
] as const;

/** 필터 · 검색어에 맞는 포인트만 */
export function visiblePoints(points: readonly Point[], filter: string, search: string): Point[] {
  const q = search.toLowerCase();
  return points.filter(
    (p) =>
      (filter === 'all' ||
        (filter === 'review' && p.confidence === 'review') ||
        filter === p.kind) &&
      `${p.labelKo} ${p.pointId} ${p.source.address} ${p.source.register}`
        .toLowerCase()
        .includes(q),
  );
}

export function kindLabel(kind: string): string {
  return kind === 'requested' ? '요청' : kind === 'recommended' ? '추천' : '미분류';
}

/** 포인트 검토 상태 배지: 상태 값(색)과 글 */
export function reviewBadge(p: Point): { status: string; label: string } {
  if (p.confidence === 'high') return { status: 'ok', label: '확실' };
  if (p.reviewStatus === 'pending') return { status: 'review', label: '확인 필요' };
  const label =
    p.reviewStatus === 'edited'
      ? '사람 수정'
      : p.reviewStatus === 'agent_edited'
        ? 'Agent 수정'
        : '항목 승인 완료';
  return { status: p.reviewStatus, label };
}

/** 주소 ?point=의 포인트, 없으면 첫 포인트 */
export function selectedPoint(job: Job | undefined, pointId: string | null): Point | undefined {
  if (job?.type !== 'integration') return undefined;
  return job.points?.find((p) => p.pointId === pointId) ?? job.points?.[0];
}

export const WORD_ORDERS = ['ABCD', 'CDAB', 'BADC', 'DCBA'] as const;
type WordOrder = (typeof WORD_ORDERS)[number];

/** 변환 설정 수정 폼 → B2 changes. 두 칸 순서는 고를 수 있는 값만 받는다 */
export function changesFromForm(form: FormData): Schema<'ReviewChanges'> {
  const order = String(form.get('wordOrder'));
  return {
    unit: String(form.get('unit')),
    scale: Number(form.get('scale')),
    wordOrder: WORD_ORDERS.find((w): w is WordOrder => w === order) ?? null,
    choice: null,
  };
}

/** 계산식 끝의 배율(raw * 0.001 → 0.001). 없으면 1 */
export function scaleOf(expr: string): number {
  return Number(expr.match(/\*\s*([0-9.e+-]+)\s*$/)?.[1] ?? 1);
}

/** 현장 확인 · 인계 체크리스트. 승인(B3 siteChecks)으로 보내 작업에 남기고, A5 siteChecks로 다시 그린다 */
export const SITE_CHECKS = [
  { id: 'swap', label: '두 칸 순서(SWAP)의 실제 설정' },
  { id: 'giga', label: 'Giga 카운터의 곱셈값' },
  { id: 'ct_pt', label: 'CT·PT 비율 반영 여부' },
];

export type SiteCheck = { id: string; label: string; checked: boolean };

/** 승인 뒤에는 서버에 남은 체크(A5 siteChecks), 승인 전에는 이 화면에서 고른 것 */
export function siteChecksOf(job: Job, picked: readonly string[]): SiteCheck[] {
  if (job.siteChecks)
    return job.siteChecks.map((c) => ({ id: c.id, label: c.label, checked: c.checked }));
  return SITE_CHECKS.map((c) => ({ ...c, checked: picked.includes(c.id) }));
}
