// 시험 더블이 기억하는 서버 상태(작업 · 업로드 · 설비 · 제어 제안 · 역할 · 멱등 키 · 가상 미터)와 공용 도구.
import { HttpResponse } from 'msw';
import type { Job, JobCreate, Problem, Schema } from '@/types/api';
import { copy } from './examples';
import { makePoints } from './points';

export type RecordJob = { job: Job; input: JobCreate; version: number; created: number };
export type Role = 'admin' | 'member' | 'none';
export type Store = {
  jobs: Record<string, RecordJob>;
  uploads: Record<string, { name: string; uploaded: boolean }>;
  devices: Schema<'Device'>[];
  controls: Schema<'ControlList'>;
  role: Role;
  keys: Record<string, { body: string; data: unknown; status: number }>;
  volt: number;
  alarms: Schema<'Alarms'>;
  /** 30527번 칸 전체 값 · 램프(ms) */
  alarmBits?: number;
  rampMs?: number;
};

/** 시험 더블 가상 미터의 기준 전압 — C4 reset이 돌아가는 값 */
export const BASE_VOLT = 220.9;

function initial(seedJob = false): Store {
  const job = copy<Job>('A5.res');
  job.status = 'review';
  job.step = 'finish';
  job.points = makePoints();
  job.reviewLeft = 2;
  job.repair = { attempt: 1, max: 3, state: 'passed' };
  return {
    jobs: seedJob
      ? {
          [job.jobId]: {
            job,
            input: copy<JobCreate>('A4.req'),
            version: 1,
            created: Date.now() - 15000,
          },
        }
      : {},
    uploads: {},
    devices: copy<Schema<'DeviceList'>>('C1.res').items,
    controls: copy<Schema<'ControlList'>>('E3.res'),
    role: 'admin',
    keys: {},
    volt: BASE_VOLT,
    alarms: { pf: false, freq: false, thd: false },
    alarmBits: 0,
    rampMs: 0,
  };
}

const STORE_KEY = 'autobridge.msw.contract-v1';
function load() {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORE_KEY);
    if (!raw) return initial();
    const saved = JSON.parse(raw) as Store;
    // Drop only the old built-in fixture; keep every user-created request.
    const seededId = copy<Job>('A5.res').jobId;
    if (saved.jobs[seededId]) {
      delete saved.jobs[seededId];
      localStorage.setItem(STORE_KEY, JSON.stringify(saved));
    }
    return saved;
  } catch {
    return initial();
  }
}

/** 지금 상태. resetMock이 새 객체로 바꾸므로 늘 이 이름으로 읽는다(ESM 바인딩) */
export let store = load();

export function persist() {
  if (typeof localStorage !== 'undefined') localStorage.setItem(STORE_KEY, JSON.stringify(store));
}

/** 시험마다 처음 상태(검토 대기 작업 하나가 있는 관리자 세션)로 돌린다 */
export function resetMock() {
  store = initial(true);
  persist();
}

/** 시험에서 로그인 역할을 바꾼다(member로 관리자 전용 화면 · 403을 본다) */
export function setRole(role: Role) {
  store.role = role;
  persist();
}

/** 주소 검색어(?scenario= · ?auth= · ?jobStatus=). 시험 환경에서는 location이 없을 수 있다 */
export const param = (name: string, fallback = '') =>
  typeof location === 'undefined'
    ? fallback
    : (new URLSearchParams(location.search).get(name) ?? fallback);

export function problem(
  status: number,
  code: Problem['code'],
  title: string,
  instance = 'mock',
): Problem {
  return {
    type: `https://autobridge.dev/problems/${code.toLowerCase().replaceAll('_', '-')}`,
    title,
    status,
    detail: title,
    instance,
    code,
    requestId: 'req_mock_' + crypto.randomUUID(),
  };
}

export function fail(status: number, code: Problem['code'], title: string, instance: string) {
  return HttpResponse.json(problem(status, code, title, instance), {
    status,
    headers: { 'Content-Type': 'application/problem+json', 'X-Request-Id': 'req_mock' },
  });
}
