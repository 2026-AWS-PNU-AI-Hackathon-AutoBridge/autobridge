// 시험 측정 실행기(브라우저 메모리). 탭을 바꿔도 시험이 계속되도록 컴포넌트 밖에 둔다.
// 화면과 같은 조회(C1 · C2 쿼리)를 캐시를 거치지 않고 새로 불러, 한 번의 왕복 시간을 이 브라우저에서 잰다.
// 받은 값은 React Query 캐시에도 들어가 BMS 화면이 함께 쓴다.

import type { QueryClient } from '@tanstack/react-query';
import { describeApiError } from '@/shared/api/errors';
import { devicesQuery, readingQuery } from '@/shared/api/queries';
import { auditStore } from '../audit/audit-store';
import { devicesFromApi, emptyReading, readingFromApi, withReadings } from '../model/devices';
import type { DeviceSummary, MeterReading } from '../types';
import { evaluate } from './test-eval';
import type { TestConfig, TestRun, TestSample } from './test-types';

type State = { runs: readonly TestRun[]; activeId: string | null };

const RUN_MAX = 10;
let state: State = { runs: [], activeId: null };
let seq = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;
let client: QueryClient | null = null;

/** C1 · C2를 캐시를 거치지 않고 새로 받는다 */
async function fetchFresh(ids: readonly string[]) {
  if (!client) throw new Error('시험 실행기에 QueryClient가 없습니다.');
  const c = client;
  const [list, readings] = await Promise.all([
    c.fetchQuery({ ...devicesQuery(), staleTime: 0 }),
    Promise.all(ids.map((id) => c.fetchQuery({ ...readingQuery(id), staleTime: 0 }))),
  ]);
  const byId = new Map<string, MeterReading>(
    ids.map((id, i) => {
      const r = readings[i];
      return [id, r ? readingFromApi(r) : emptyReading()];
    }),
  );
  return { devices: devicesFromApi(list), readings: byId };
}
const listeners = new Set<() => void>();

function emit(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

function updateRun(id: string, fn: (run: TestRun) => TestRun) {
  emit({ ...state, runs: state.runs.map((r) => (r.id === id ? fn(r) : r)) });
}

function finish(id: string, reason: 'done' | 'stopped') {
  if (timer) clearInterval(timer);
  timer = null;
  const now = Date.now();
  updateRun(id, (r) => ({ ...r, state: reason, endedAt: now }));
  emit({ ...state, activeId: null });
  const run = state.runs.find((r) => r.id === id);
  if (run) {
    const results = evaluate(run);
    const passed = results.filter((r) => r.pass).length;
    auditStore.record({
      category: '시험',
      action: reason === 'done' ? '시험 완료' : '시험 중지',
      target: run.id,
      detail: `설비 ${results.length}대 중 기준 충족 ${passed}대 · 조회 ${run.attempts}회`,
      result: passed === results.length ? '성공' : '실패',
      at: now,
    });
  }
}

async function tick(id: string) {
  const run = state.runs.find((r) => r.id === id);
  if (!run || run.state !== 'running' || inFlight) return;
  if (Date.now() - run.startedAt >= run.config.durationMs) {
    finish(id, 'done');
    return;
  }
  inFlight = true;
  const t0 = performance.now();
  const ids = run.config.deviceIds;
  let samples: Record<string, TestSample>;
  try {
    const fresh = await fetchFresh(ids);
    const latency = performance.now() - t0;
    const t = Date.now();
    const summaries = fresh.devices.filter((d) => ids.includes(d.id));
    const items = withReadings(summaries, fresh.readings);
    samples = Object.fromEntries(
      ids.map((deviceId) => {
        const item = items.find((d) => d.id === deviceId);
        const sample: TestSample = {
          t,
          ok: Boolean(item),
          latencyMs: item ? latency : null,
          reading: item?.reading ?? null,
          status: item?.status ?? null,
        };
        return [deviceId, sample];
      }),
    );
  } catch (error) {
    const t = Date.now();
    const message = describeApiError(error);
    samples = Object.fromEntries(
      ids.map((deviceId) => [
        deviceId,
        { t, ok: false, latencyMs: null, reading: null, status: null, error: message },
      ]),
    );
  } finally {
    inFlight = false;
  }
  updateRun(id, (r) => ({
    ...r,
    attempts: r.attempts + 1,
    samples: Object.fromEntries(
      ids.map((deviceId) => [
        deviceId,
        [...(r.samples[deviceId] ?? []), ...(samples[deviceId] ? [samples[deviceId]] : [])],
      ]),
    ),
  }));
}

export const testRunner = {
  getState(): State {
    return state;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  start(
    config: TestConfig,
    devices: readonly DeviceSummary[],
    queryClient: QueryClient,
  ): string | null {
    if (state.activeId || config.deviceIds.length === 0) return null;
    client = queryClient;
    seq += 1;
    const id = `T-${String(seq).padStart(4, '0')}`;
    const now = Date.now();
    const run: TestRun = {
      id,
      config,
      devices: Object.fromEntries(
        devices
          .filter((d) => config.deviceIds.includes(d.id))
          .map((d) => [d.id, { name: d.name, kind: d.kind, floorId: d.floorId }]),
      ),
      startedAt: now,
      endedAt: null,
      state: 'running',
      attempts: 0,
      samples: {},
    };
    emit({ runs: [run, ...state.runs].slice(0, RUN_MAX), activeId: id });
    auditStore.record({
      category: '시험',
      action: '시험 시작',
      target: id,
      detail: `설비 ${config.deviceIds.length}대 · ${config.intervalMs / 1000}초 간격 · ${config.durationMs / 1000}초`,
      at: now,
    });
    void tick(id);
    timer = setInterval(() => void tick(id), config.intervalMs);
    return id;
  },
  stop() {
    if (state.activeId) finish(state.activeId, 'stopped');
  },
  /** 기록 없이 멈추고 비운다(로그아웃) */
  reset() {
    if (timer) clearInterval(timer);
    timer = null;
    seq = 0;
    emit({ runs: [], activeId: null });
  },
};
