// 화면의 진단 상태(메모리): 설비별 최근 진단 작업과 점검 권고 처리 기록. 새로고침 · 로그아웃하면 비운다.

import { auditStore } from '../audit/audit-store';
import type { DiagnosisJob, RecommendationAction } from './diagnosis-types';

type State = {
  /** 설비 id → 최근 진단 작업 */
  jobs: ReadonlyMap<string, DiagnosisJob>;
  /** "작업ID/권고ID" → 처리 기록 */
  actions: ReadonlyMap<string, RecommendationAction>;
};

let state: State = { jobs: new Map(), actions: new Map() };
const listeners = new Set<() => void>();

function emit(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

export function recKey(jobId: string, recId: string): string {
  return `${jobId}/${recId}`;
}

export const diagnosisStore = {
  getState(): State {
    return state;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  reset() {
    emit({ jobs: new Map(), actions: new Map() });
  },
  upsertJob(job: DiagnosisJob) {
    const jobs = new Map(state.jobs);
    jobs.set(job.deviceId, job);
    emit({ ...state, jobs });
  },
  setAction(
    key: string,
    action: RecommendationAction,
    auditText: { action: string; target: string; detail: string },
  ) {
    const actions = new Map(state.actions);
    actions.set(key, action);
    emit({ ...state, actions });
    auditStore.record({ category: '조치', ...auditText, at: action.at });
  },
};
