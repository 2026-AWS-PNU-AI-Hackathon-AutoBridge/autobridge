import type { JobStatus, JobType } from '@/shared/lib/status';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import type { Schema } from '@/types/api';
import { server } from '@tests/msw/server';
import { createTestClient } from '@tests/bms/render';
import { latestRepairTraceQuery } from '../api/queries';
import { repairCandidates, traceFromApi } from '../model/jobs';
import { traceTimeline } from './trace-timeline';

const A6 = examples.public.A6.response as Schema<'Trace'>;

const job = (jobId: string, type: JobType, status: JobStatus, updatedAt: string) => ({
  jobId,
  type,
  status,
  deviceName: null,
  progress: { done: 1, total: 1 },
  source: 'web',
  updatedAt,
});

const problem404 = () =>
  HttpResponse.json(
    { title: '없음', status: 404, detail: 'x', code: 'NOT_FOUND' },
    { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
  );

describe('④ Agent 수리 타임라인 — 실제 수리 기록 고르기', () => {
  it('대화 · 대기 작업은 빼고 수리 중 · 사람 확인을 먼저, 그다음 최근 순', () => {
    const picked = repairCandidates([
      job('a', 'integration', 'done', '2026-11-21T01:00:00Z'),
      job('b', 'chat', 'done', '2026-11-21T05:00:00Z'),
      job('c', 'fault_test', 'done', '2026-11-21T03:00:00Z'),
      job('d', 'integration', 'queued', '2026-11-21T06:00:00Z'),
      job('e', 'integration', 'repairing', '2026-11-21T00:00:00Z'),
    ]);
    expect(picked.map((j) => j.jobId)).toEqual(['e', 'c', 'a']);
  });

  it('A7에서 고른 작업의 A6 기록 중 단계가 있는 첫 기록을 쓴다(404는 건너뜀)', async () => {
    const asked: string[] = [];
    server.use(
      http.get('*/api/v1/jobs', () =>
        HttpResponse.json({
          items: [
            job('job_new', 'fault_test', 'done', '2026-11-21T05:00:00Z'),
            job('job_old', 'integration', 'review', '2026-11-21T04:00:00Z'),
          ],
          nextCursor: null,
        }),
      ),
      http.get('*/api/v1/jobs/:id/trace', ({ params }) => {
        asked.push(String(params.id));
        return params.id === 'job_new'
          ? problem404()
          : HttpResponse.json({ ...A6, jobId: params.id });
      }),
    );
    const trace = await createTestClient().fetchQuery(latestRepairTraceQuery());
    expect(asked).toEqual(['job_new', 'job_old']);
    expect(trace?.jobId).toBe('job_old');
  });

  it('수리 기록이 하나도 없으면 null("아직 실행 기록 없음")', async () => {
    server.use(
      http.get('*/api/v1/jobs', () =>
        HttpResponse.json({
          items: [job('j1', 'integration', 'done', '2026-11-21T05:00:00Z')],
          nextCursor: null,
        }),
      ),
      http.get('*/api/v1/jobs/:id/trace', ({ params }) =>
        HttpResponse.json({ jobId: params.id, attempts: [], traceUrl: null }),
      ),
    );
    expect(await createTestClient().fetchQuery(latestRepairTraceQuery())).toBeNull();
  });

  it('계약 A6(시각 없이 startMs · durMs)으로 막대 위치를 계산한다', () => {
    const { bars, totalMs } = traceTimeline(traceFromApi(A6));
    // 마지막 단계: 10800 + 3000 = 13800ms
    expect(totalMs).toBe(13_800);
    expect(bars[0]?.left).toBe(0);
    expect(bars[3]?.left).toBeCloseTo((10_800 / 13_800) * 100);
    expect(bars.every((b) => b.width >= 1.5)).toBe(true);
    // 두 번째 시도는 첫 시도가 끝난 뒤에 이어 붙인다
    const two = traceFromApi({
      ...A6,
      attempts: [A6.attempts[0]!, { ...A6.attempts[0]!, attempt: 2 }],
    });
    expect(traceTimeline(two).totalMs).toBe(27_600);
  });
});
