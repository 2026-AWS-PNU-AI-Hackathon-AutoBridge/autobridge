import { isProcessingIntegration, isReviewableIntegration } from '@/shared/lib/integrationJobs';
import { STEP_LABEL, isApprovedJob, isFailedJob } from '@/shared/lib/jobSteps';
import type { Job, JobList } from '@/types/api';

type JobRow = JobList['items'][number];

/** 처리 단계(화면에 보이는 6단계) */
export const STAGES = [
  ['inspect', '문서 살피기'],
  ['parse', '표 읽기'],
  ['standardize', '표준화'],
  ['validate', '규칙 검사'],
  ['generate', '어댑터 생성'],
  ['twin_test', '가상 시험'],
] as const;

/**
 * A5 step → 처리 단계 순번. progress(done/total)는 ParsePages 쪽 묶음 수라 단계 순번이 아니다(계약 3절).
 * 실제 단계 함수 이름은 twintest, 계약 예시는 twin_test — 둘 다 받는다. repair는 가상 시험 단계 안이다.
 */
const STEP_INDEX: Record<string, number> = {
  inspect: 0,
  parse: 1,
  standardize: 2,
  validate: 3,
  generate: 4,
  twin_test: 5,
  twintest: 5,
  repair: 5,
  finish: 6,
};

/** 지금 단계 순번: 검토 · 승인 · 완료면 모든 단계를 마침 */
export function currentStage(job: Pick<Job, 'status' | 'step'>): number {
  if (job.status === 'review' || isApprovedJob(job.status)) return STAGES.length;
  return job.step ? (STEP_INDEX[job.step] ?? 0) : 0;
}

/** 작업 기록(logs[].step) 필터용 — 실제 이름(twintest · repair)도 가상 시험으로 묶는다 */
export const stageOf = (step: string | null) =>
  step === 'twintest' || step === 'repair' ? 'twin_test' : step;

const timeFormat = new Intl.DateTimeFormat('ko-KR', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** A7 한 줄 요약: 접수 시각 · 지금 단계 · 토큰 · 비용(칸이 없으면 뺀다) */
export function jobMeta(j: JobRow): string {
  return [
    j.createdAt ? `${timeFormat.format(new Date(j.createdAt))} 접수` : '',
    j.stage ? (STEP_LABEL[j.stage] ?? j.stage) : '',
    j.tokens ? `토큰 ${(j.tokens.input + j.tokens.output).toLocaleString('ko-KR')}` : '',
    typeof j.costUsd === 'number' ? `비용 $${j.costUsd.toFixed(4)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** 작업 목록 상태 묶음 */
export const GROUPS = [
  ['all', '전체'],
  ['progress', '처리 중'],
  ['review', '검토 대기'],
  ['failed', '실패 · 확인 필요'],
  ['done', '완료'],
] as const;
export type Group = (typeof GROUPS)[number][0];

export function inGroup(item: JobRow, group: Group): boolean {
  if (group === 'all') return true;
  if (group === 'progress') return isProcessingIntegration(item);
  if (group === 'review') return isReviewableIntegration(item);
  if (group === 'failed') return isFailedJob(item.status);
  return isApprovedJob(item.status);
}

/** Step Functions 실행 ARN(arn:aws:states:<리전>:<계정>:execution:…) → 콘솔 주소 */
export function consoleUrl(arn: string) {
  const region = arn.split(':')[3] || 'ap-northeast-2';
  return `https://${region}.console.aws.amazon.com/states/home?region=${region}#/executions/details/${encodeURIComponent(arn)}`;
}
