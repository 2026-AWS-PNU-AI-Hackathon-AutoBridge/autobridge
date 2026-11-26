import type { JobStatus } from './status';

/**
 * 작업 단계(A5 step · A7 stage) 이름 → 화면 이름. 실제 단계 함수 이름은 twintest, 계약 예시는 twin_test라
 * 둘 다 받는다. repair(수리 Agent)는 가상 시험 단계 안에서 돈다.
 */
export const STEP_LABEL: Record<string, string> = {
  inspect: '문서 검사',
  parse: '표 읽기',
  standardize: '표준 매핑',
  validate: '규칙 검사',
  generate: '프로파일 생성',
  twin_test: '가상 미터 시험',
  twintest: '가상 미터 시험',
  repair: 'Agent 수리',
  finish: '마무리',
};

/** 단계 이름을 화면 이름으로. 모르는 단계는 그대로, 단계가 없으면 null */
export function stepLabel(step: string | null | undefined): string | null {
  if (!step) return null;
  return STEP_LABEL[step] ?? step;
}

/** 실패해 사람이 봐야 하는 작업 상태 */
export const FAILED_JOB_STATUSES = [
  'failed',
  'needs_human',
] as const satisfies readonly JobStatus[];

/** 승인이 끝난 작업 상태 */
export const APPROVED_JOB_STATUSES = ['approved', 'done'] as const satisfies readonly JobStatus[];

export function isFailedJob(status: string): boolean {
  return (FAILED_JOB_STATUSES as readonly string[]).includes(status);
}

/** 승인이 끝난 작업 상태(산출물을 받을 수 있다) */
export function isApprovedJob(status: string): boolean {
  return (APPROVED_JOB_STATUSES as readonly string[]).includes(status);
}
