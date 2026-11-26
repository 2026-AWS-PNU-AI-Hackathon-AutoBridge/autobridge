import { waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import examples from '@contracts/examples.json';
import { ApiError } from '@/shared/api/errors';
import type { Schema } from '@/types/api';
import { server } from '@tests/msw/server';
import { renderHookWithClient } from '@tests/bms/render';
import { diagnosisStore } from '../diagnosis/diagnosis-store';
import { simStore } from '../simulation/sim-store';
import type { FaultJob } from '../simulation/sim-types';
import { useDiagnosisPolling } from './useDiagnosisPolling';
import { FAULT_WATCH_MAX_MS, nextFaultJob, useFaultJobPolling } from './useFaultJobPolling';

const ex = examples.public;
const A5 = ex.A5.response as unknown as Schema<'Job'>;

const fault = (jobId: string): FaultJob => ({
  jobId,
  deviceId: 'dev_1',
  deviceName: 'PM-01',
  type: 'SCALE',
  startedAt: Date.now(),
  finishedAt: null,
  status: 'RUNNING',
  resultText: null,
});

const job = (jobId: string, patch: Partial<Schema<'Job'>>) =>
  HttpResponse.json({ ...A5, jobId, updatedAt: '2026-11-21T05:10:00Z', ...patch });

afterEach(() => {
  simStore.reset();
  diagnosisStore.reset();
});

describe('고장 주입 시험 결과 확인(A5)', () => {
  it('진행 중인 시험을 A5로 확인하다가 끝나면 시연 기록에 결과를 남긴다', async () => {
    server.use(
      http.get('*/api/v1/jobs/:id', ({ params }) =>
        job(String(params.id), {
          type: 'fault_test',
          status: 'done',
          repair: { ...A5.repair, attempt: 1 },
        }),
      ),
    );
    simStore.addFault(fault('job_f1'));
    renderHookWithClient(() => useFaultJobPolling());
    await waitFor(() => expect(simStore.getState().jobs[0]?.status).toBe('DETECTED'));
  });

  it('형식 오류 · 4xx는 "확인 불가"로 끝내고, 일시 오류(5xx)는 다음 주기를 기다린다', () => {
    const f = fault('job_x');
    const now = f.startedAt + 1_000;
    const http404 = new ApiError({ kind: 'http', status: 404, title: '작업 없음' });
    expect(nextFaultJob(f, { error: http404 }, now)).toMatchObject({
      status: 'UNKNOWN',
      resultText: '작업 없음',
    });
    expect(nextFaultJob(f, { error: new ApiError({ kind: 'http', status: 503 }) }, now)).toBeNull();
    expect(
      nextFaultJob(f, { data: { ...A5, jobId: 'job_x', type: 'chat' }, error: null }, now),
    ).toMatchObject({ status: 'UNKNOWN', resultText: expect.stringContaining('서버 응답') });
    expect(
      nextFaultJob(
        f,
        { data: { ...A5, jobId: 'job_x', type: 'fault_test', status: 'repairing' }, error: null },
        now,
      ),
    ).toBeNull();
  });

  it('최대 대기 시간을 넘기면 "확인 불가"로 끝낸다', () => {
    const f = fault('job_slow');
    expect(nextFaultJob(f, { error: null }, f.startedAt + FAULT_WATCH_MAX_MS + 1)).toMatchObject({
      status: 'UNKNOWN',
      resultText: expect.stringContaining('결과를'),
    });
  });
});

describe('진단 작업 확인(A5 → E2)', () => {
  it('진단 작업이 끝나면 E2를 다시 읽어 결과를 남기고, 제어 제안이 있으면 알린다', async () => {
    server.use(
      http.get('*/api/v1/jobs/:id', ({ params }) =>
        job(String(params.id), { type: 'diagnosis', status: 'done' }),
      ),
      http.get('*/api/v1/devices/:id/diagnosis', ({ params }) =>
        HttpResponse.json({ ...ex.E2.response, deviceId: params.id }),
      ),
    );
    diagnosisStore.upsertJob({
      jobId: 'job_d1',
      deviceId: 'dev_1',
      deviceName: 'PM-01',
      requestedAt: Date.now(),
      completedAt: null,
      status: 'RUNNING',
      finding: null,
      proposals: {},
      error: null,
    });
    const changed = vi.fn();
    renderHookWithClient(() => useDiagnosisPolling(changed));
    await waitFor(() => expect(diagnosisStore.getState().jobs.get('dev_1')?.status).toBe('DONE'));
    expect(diagnosisStore.getState().jobs.get('dev_1')).toMatchObject({
      jobId: 'job_d1',
      reportOnly: false,
    });
    expect(changed).toHaveBeenCalled();
  });

  it('진단 작업이 실패하면 이유와 함께 실패로 끝낸다', async () => {
    server.use(
      http.get('*/api/v1/jobs/:id', ({ params }) =>
        job(String(params.id), {
          type: 'diagnosis',
          status: 'failed',
          error: { code: 'X', message: 'Bedrock 응답 없음' },
        }),
      ),
    );
    diagnosisStore.upsertJob({
      jobId: 'job_d2',
      deviceId: 'dev_2',
      deviceName: 'PM-02',
      requestedAt: Date.now(),
      completedAt: null,
      status: 'RUNNING',
      finding: null,
      proposals: {},
      error: null,
    });
    renderHookWithClient(() => useDiagnosisPolling(() => {}));
    await waitFor(() =>
      expect(diagnosisStore.getState().jobs.get('dev_2')).toMatchObject({
        status: 'FAILED',
        error: 'Bedrock 응답 없음',
      }),
    );
  });
});
