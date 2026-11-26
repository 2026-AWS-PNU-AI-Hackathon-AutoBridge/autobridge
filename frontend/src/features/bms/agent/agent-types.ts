// 작업(Agent) 처리 기록 화면 모델. 계약 A7(작업 목록) · A6(수리 기록)에서 model/jobs.ts가 만든다.

import type { JobStatus } from '@/shared/lib/status';

export type { JobStatus };

export type AgentJob = {
  id: string;
  status: JobStatus;
  /** 설비 이름. 서버가 모르면 작업 종류(A7 type) */
  request: string;
  createdAt: string | null;
  updatedAt: string;
  /** 지금 단계(A7 stage = A5 step). 없으면 null */
  stage: string | null;
  tokens: { input: number; output: number } | null;
  /** null = 미산정 */
  costUsd: number | null;
};

export type AgentSpan = {
  /** 계약 A6 tool(도구 · 단계 이름) */
  name: string;
  /** none = 판정 없음(계약 A6 result: null) */
  status: 'ok' | 'error' | 'running' | 'none';
  durationMs: number;
  /** 시도 안 시작 오프셋(ms, 계약 A6 startMs) */
  startMs: number;
  /** 계약 A6 attempts[].attempt */
  attempt: number;
  tokens: number;
  detail: string | null;
};

export type AgentTrace = {
  jobId: string;
  attempts: number;
  spans: AgentSpan[];
  traceUrl: string | null;
};

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  queued: '대기',
  running: '처리 중',
  repairing: '처리 중',
  review: '검토 대기',
  needs_human: '검토 필요',
  approved: '승인됨',
  done: '완료',
  failed: '실패',
};

/** 단계(A7 stage · A5 step)와 수리 Agent 도구(A6 tool) 이름 → 화면 이름 */
const STEP_LABEL: Record<string, string> = {
  inspect: '문서 검사',
  parse: '문서 파싱',
  standardize: '표준 매핑',
  validate: '프로파일 검증',
  generate: '어댑터 생성',
  twin_test: '가상 현장 시험',
  // ai pipeline handlers · infra STEPS의 실제 단계 이름
  twintest: '가상 현장 시험',
  repair: '프로파일 수리',
  finish: '마무리',
  inspect_document: '문서 검사',
  parse_chunk: '문서 파싱',
  map_to_standard: '표준 매핑',
  validate_profile: '프로파일 검증',
  generate_adapter: '어댑터 생성',
  run_twin_test: '가상 현장 시험',
  repair_profile: '프로파일 수리',
  finalize: '마무리',
};

/** 단계 이름. 화면이 모르는 도구 이름(계약 A6 tool)은 그대로 보여 준다 */
export function stageLabel(name: string): string {
  return STEP_LABEL[name] ?? name;
}
