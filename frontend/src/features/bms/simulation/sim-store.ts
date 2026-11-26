// 가상 미터 시연 기록(메모리). sim-service가 서버에 보낸 뒤 설정 · 작업 기록만 여기에 남긴다.
// 적용 중인 설정은 새로고침 뒤 C7로 다시 읽어 restore로 채운다.

import { auditStore } from '../audit/audit-store';
import type { FaultJob, Injection, SimLogEntry, SimState } from './sim-types';
import { FAULT_LABEL } from './sim-types';

const LOG_MAX = 30;

let state: SimState = { injections: new Map(), jobs: [], log: [] };
let logSeq = 0;
const listeners = new Set<() => void>();

function emit(next: SimState) {
  state = next;
  listeners.forEach((l) => l());
}

function withLog(entry: Omit<SimLogEntry, 'id'>): readonly SimLogEntry[] {
  logSeq += 1;
  return [{ ...entry, id: logSeq }, ...state.log].slice(0, LOG_MAX);
}

export const simStore = {
  getState(): SimState {
    return state;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  reset() {
    logSeq = 0;
    emit({ injections: new Map(), jobs: [], log: [] });
  },

  /** C4로 서버에 적용한 설정을 기록한다 */
  applyTwin(injection: Injection) {
    auditStore.record({
      category: '시연 주입',
      action: '가상 미터 설정',
      target: `${injection.deviceId} · ${injection.deviceName}`,
      detail: injection.summary,
      at: injection.startAt,
    });
    const injections = new Map(state.injections);
    injections.set(injection.deviceId, injection);
    emit({
      ...state,
      injections,
      log: withLog({
        at: injection.startAt,
        deviceId: injection.deviceId,
        type: 'inject',
        text: `${injection.deviceName} — ${injection.summary}`,
      }),
    });
  },

  /** 서버(C7)에서 다시 읽은 적용 중인 설정으로 바꾼다. 감사 기록은 남기지 않는다(새 조작이 아님) */
  restore(injections: readonly Injection[]) {
    const next = new Map(injections.map((inj) => [inj.deviceId, inj]));
    const same =
      next.size === state.injections.size &&
      [...next].every(([id, inj]) => {
        const old = state.injections.get(id);
        return old?.summary === inj.summary && old.startAt === inj.startAt;
      });
    if (same) return;
    emit({
      ...state,
      injections: next,
      log: injections.length
        ? withLog({
            at: Date.now(),
            deviceId: '*',
            type: 'inject',
            text: `서버 가상 미터에서 적용 중인 설정 ${injections.length}건을 다시 읽었습니다`,
          })
        : state.log,
    });
  },

  clear(deviceId: string, now: number) {
    const inj = state.injections.get(deviceId);
    if (!inj) return;
    auditStore.record({
      category: '시연 주입',
      action: '설정 해제',
      target: `${deviceId} · ${inj.deviceName}`,
      detail: '원래 값으로 복구',
      at: now,
    });
    const injections = new Map(state.injections);
    injections.delete(deviceId);
    emit({
      ...state,
      injections,
      log: withLog({
        at: now,
        deviceId,
        type: 'clear',
        text: `${inj.deviceName} — 설정 해제(복구)`,
      }),
    });
  },

  clearAll(now: number) {
    if (state.injections.size === 0) return;
    const count = state.injections.size;
    auditStore.record({
      category: '시연 주입',
      action: '모두 해제',
      target: `${count}건`,
      detail: '원래 값으로 복구',
      at: now,
    });
    emit({
      ...state,
      injections: new Map(),
      log: withLog({ at: now, deviceId: '*', type: 'clear', text: `설정 ${count}건 모두 해제` }),
    });
  },

  /** 시작한 고장 주입 시험 작업(C5)을 목록에 넣는다 */
  addFault(job: FaultJob): FaultJob {
    auditStore.record({
      category: '시험',
      action: '고장 주입 시험 시작',
      target: `${job.jobId} · ${job.deviceName}`,
      detail: `${job.type} (${FAULT_LABEL[job.type].name}) · 활성 프로파일은 바꾸지 않음`,
      at: job.startedAt,
    });
    emit({
      ...state,
      jobs: [job, ...state.jobs].slice(0, 20),
      log: withLog({
        at: job.startedAt,
        deviceId: job.deviceId,
        type: 'fault',
        text: `${job.deviceName} — 고장 주입 시험 ${job.jobId} 시작 (${job.type})`,
      }),
    });
    return job;
  },

  /** 끝난 시험 작업의 결과를 반영한다 */
  finishFault(job: FaultJob) {
    const end = job.finishedAt ?? Date.now();
    const result =
      job.status === 'DETECTED' ? '오류 검출' : job.status === 'MISSED' ? '미검출' : '확인 불가';
    emit({
      ...state,
      jobs: state.jobs.map((j) => (j.jobId === job.jobId ? job : j)),
      log: withLog({
        at: end,
        deviceId: job.deviceId,
        type: 'fault',
        text: `${job.deviceName} — ${job.jobId} 완료: ${result}`,
      }),
    });
    auditStore.record({
      category: '시험',
      action: '고장 주입 시험 완료',
      target: `${job.jobId} · ${job.deviceName}`,
      detail: `${job.type} · ${result}`,
      at: end,
    });
  },
};
