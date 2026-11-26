import type { JobStatus, JobType } from '@/shared/lib/status';
import { describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import { ApiError } from '@/shared/api/errors';
import type { Schema } from '@/types/api';
import { splitAttempts } from '../components/AgentPanel';
import type { FaultJob } from '../simulation/sim-types';
import { agentJobsFromApi, faultJobFromApi, jobStateFromApi, traceFromApi } from './jobs';
import { notificationsFromApi, regressionFromApi, testSummaryFromApi } from './tests';

const ex = examples.public;
const A7 = ex.A7.response as Schema<'JobList'>;
const A6 = ex.A6.response as Schema<'Trace'>;
const A5 = ex.A5.response as unknown as Schema<'Job'>;

describe('계약 응답 → BMS 화면 모델 (A7 · A6 · D1 · D2 · E5)', () => {
  it('A7 작업 목록은 계약 상태 · 단계를 그대로 쓴다', () => {
    expect(agentJobsFromApi(A7)).toEqual([
      {
        id: 'job_01JD3R0A2B3C4D5E6F7G8H9J0K',
        status: 'review',
        request: 'PM-01',
        createdAt: '2026-11-21T05:00:00Z',
        updatedAt: '2026-11-21T05:01:30Z',
        stage: 'finish',
        tokens: { input: 41200, output: 18000 },
        costUsd: 0.2104,
      },
    ]);
    // createdAt · stage · tokens · costUsd가 없으면 "—" · 미산정
    const { createdAt: _c, stage: _s, tokens: _t, costUsd: _u, ...old } = A7.items[0]!;
    expect(agentJobsFromApi({ items: [old], nextCursor: null })[0]).toMatchObject({
      createdAt: null,
      stage: null,
      tokens: null,
      costUsd: null,
    });
  });

  it('A6 수리 기록은 시도 번호 · 도구 · 걸린 시간을 남긴다', () => {
    const trace = traceFromApi(A6);
    expect(trace).toMatchObject({ jobId: 'job_01JD3R0A2B3C4D5E6F7G8H9J0K', attempts: 1 });
    expect(trace.traceUrl).toBeNull();
    expect(trace.spans).toHaveLength(4);
    expect(trace.spans[0]).toEqual({
      name: 'run_twin_test',
      status: 'error',
      durationMs: 3100,
      startMs: 0,
      attempt: 1,
      tokens: 0,
      detail: '24항목 중 4 실패',
    });
    // 계약 예시 result: fail · null · null · pass
    expect(trace.spans.map((s) => s.status)).toEqual(['error', 'none', 'none', 'ok']);
    expect(splitAttempts(trace.spans).map((a) => [a.no, a.result])).toEqual([[1, 'fail']]);
    const judged = (results: (string | null)[]) => {
      const attempt = structuredClone(A6.attempts[0]!);
      attempt.spans = attempt.spans
        .slice(0, results.length)
        .map((s, i) => ({ ...s, result: (results[i] ?? null) as 'pass' | 'fail' | null }));
      return splitAttempts(traceFromApi({ ...A6, attempts: [attempt] }).spans);
    };
    expect(judged([null, null])[0]?.result).toBe('none');
    expect(judged([null, 'pass'])[0]?.result).toBe('pass');
  });

  it('D1 요약: 측정 전 데이터는 측정 전으로 보인다', () => {
    expect(testSummaryFromApi(ex.D1.response as Schema<'TestSummary'>)).toEqual({
      measured: false,
      jobsTested: 24,
      passed: 0,
      failed: 24,
      reports: [
        {
          jobId: 'job_01JD3R0A2B3C4D5E6F7G8H9J0K',
          deviceName: 'PM-01',
          passed: true,
          checkedAt: '2026-11-21T05:01:30Z',
          evidenceUrl: null,
        },
      ],
    });
    const { reports: _r, ...noReports } = ex.D1.response as Schema<'TestSummary'>;
    expect(testSummaryFromApi(noReports).reports).toEqual([]);
  });

  it('D2 정기 시험', () => {
    expect(regressionFromApi(ex.D2.response as Schema<'Regression'>)).toEqual({
      runs: [
        {
          id: '2026-11-21T06:00:00Z',
          startedAt: '2026-11-21T06:00:00Z',
          finishedAt: '2026-11-21T06:00:00Z',
          total: null,
          passed: null,
          failed: 0,
          passRate: 1,
        },
      ],
      evalScoresAvailable: true,
    });
  });

  it('E5 알림', () => {
    expect(notificationsFromApi(ex.E5.response as Schema<'NotificationList'>)).toEqual([
      {
        id: 'ntf_01JD3W0A2B3C4D5E6F7G8H9J0K',
        at: '2026-11-21T05:20:00Z',
        kind: 'alarm',
        requestId: null,
        deviceId: 'dev_01JD3S1A2B3C4D5E6F7G8H9J0K',
        jobId: null,
        linkScreen: 'control',
        message: 'BMS / 3F / PM-01 · 역률 경보 · 역률 0.89 (기준 0.90)',
      },
    ]);
  });

  it('계약에 없는 상태 · 종류 값은 지어내지 않고 형식 오류로 멈춘다', () => {
    const job = A7.items[0]!;
    expect(() =>
      agentJobsFromApi({ items: [{ ...job, status: 'ACTIVE' as never }], nextCursor: null }),
    ).toThrow(ApiError);
    const badResult = structuredClone(A6);
    badResult.attempts[0]!.spans[0]!.result = 'ok' as never;
    expect(() => traceFromApi(badResult)).toThrow(ApiError);
    const note = (ex.E5.response as Schema<'NotificationList'>).items[0]!;
    expect(() => notificationsFromApi({ items: [{ ...note, type: 'unknown' as never }] })).toThrow(
      ApiError,
    );
  });
});

describe('A5 작업 상태', () => {
  const fault: FaultJob = {
    jobId: 'job_f',
    deviceId: 'dev_1',
    deviceName: 'PM-01',
    type: 'WORD_ORDER',
    startedAt: 0,
    finishedAt: null,
    status: 'RUNNING',
    resultText: null,
  };
  const a5 = (status: JobStatus, attempt: number, type: JobType = 'fault_test'): Schema<'Job'> => ({
    ...A5,
    jobId: 'job_f',
    type,
    status,
    updatedAt: '2026-11-21T05:10:00Z',
    repair: { ...A5.repair, attempt },
  });

  it('고장 주입 시험: 수리를 거쳐 끝나면 검출, 수리 없이 통과면 미검출, 실패는 확인 불가', () => {
    expect(faultJobFromApi(a5('running', 0), fault, '워드 순서')).toBe(fault);
    expect(faultJobFromApi(a5('done', 1), fault, '워드 순서')).toMatchObject({
      status: 'DETECTED',
      finishedAt: Date.parse('2026-11-21T05:10:00Z'),
    });
    expect(faultJobFromApi(a5('done', 0), fault, '워드 순서').status).toBe('MISSED');
    expect(faultJobFromApi(a5('needs_human', 3), fault, '워드 순서').status).toBe('DETECTED');
    expect(faultJobFromApi(a5('failed', 0), fault, '워드 순서')).toMatchObject({
      status: 'UNKNOWN',
      resultText: expect.stringContaining('failed'),
    });
    expect(() => faultJobFromApi(a5('done', 0, 'chat'), fault, 'x')).toThrow(ApiError);
    expect(() => faultJobFromApi({ ...a5('done', 0), jobId: 'other' }, fault, 'x')).toThrow(
      ApiError,
    );
    expect(() => faultJobFromApi(a5('cancelled' as never, 0), fault, 'x')).toThrow(ApiError);
  });

  it('진단 작업: 오류 문장은 message → code 순으로 고른다', () => {
    const job = { ...a5('failed', 0, 'diagnosis'), error: { code: 'BEDROCK_DOWN' } };
    expect(jobStateFromApi(job, 'job_f')).toEqual({
      status: 'failed',
      updatedAt: '2026-11-21T05:10:00Z',
      error: 'BEDROCK_DOWN',
    });
    expect(jobStateFromApi({ ...job, error: null }, 'job_f').error).toBeNull();
    expect(() => jobStateFromApi(job, 'other')).toThrow(ApiError);
  });
});
