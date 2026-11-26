import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import { server } from '@tests/msw/server';
import {
  applyTwin,
  bitsToMask,
  clearTwin,
  maskToBits,
  setMeterComm,
  startFault,
  syncTwins,
} from './sim-service';
import { simStore } from './sim-store';
import type { Injection } from './sim-types';

const ex = examples.public;
const device = { id: 'PM-3F-01', name: '3층 분전반' };
const injection = (volt: Injection['volt'], alarms: number[] = []): Injection => ({
  deviceId: device.id,
  deviceName: device.name,
  startAt: 0,
  volt,
  alarms,
  comm: 'normal',
  summary: 'test',
});

describe('C4 · C5 가상 미터 시연은 서버로 보낸다', () => {
  it('C4: sends volt · alarmBits · rampMs and keeps what the server wrote', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.put('*/api/v1/twin/:id', async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(ex.C4.response);
      }),
    );
    const applied = await applyTwin(injection({ fromV: 220, targetV: 231, rampMs: 5000 }, [3]));
    expect(bodies[0]).toEqual({ volt: 231, alarmBits: 8, rampMs: 5000 });
    // 서버가 적은 값: 목표 230 V · 기준 220.9 V · 비트 3
    expect(applied).toMatchObject({
      volt: { fromV: 220.9, targetV: 230, rampMs: 5000 },
      alarms: [3],
    });
    expect(simStore.getState().injections.get(device.id)?.volt?.targetV).toBe(230);
    // 알람 비트만: 전압은 null(지금 목표 유지)
    await applyTwin(injection(null, [3]));
    expect(bodies[1]).toEqual({ volt: null, alarmBits: 8, rampMs: 0 });
  });

  it('C4: 복구는 reset:true, 새로고침 뒤 C7로 적용 중인 설정을 다시 읽는다', async () => {
    const bodies: unknown[] = [];
    const base = ex.C4.response;
    const reset = {
      desired: {
        ...base.desired,
        volt: 220.9,
        alarms: { pf: false, freq: false, thd: false },
        alarmBits: 0,
        rampMs: 0,
      },
      reported: base.reported,
    };
    server.use(
      http.put('*/api/v1/twin/:id', async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(reset);
      }),
      http.get('*/api/v1/twin/:id', ({ params }) =>
        params.id === 'PM-SHARED'
          ? // 가상 미터를 함께 보지만 C4로 바꾸지 않은 설비: 기준 전압을 모름 → 적용 중인 설정이 아님
            HttpResponse.json({
              desired: base.desired,
              reported: { ...base.reported, baseVolt: null },
            })
          : params.id === 'PM-OTHER'
            ? HttpResponse.json(
                { title: '가상 미터가 아닙니다', status: 409, code: 'CONFLICT', requestId: 'r' },
                { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
              )
            : HttpResponse.json(base),
      ),
    );
    expect(
      await syncTwins(
        [device, { id: 'PM-OTHER', name: '일반 미터' }, { id: 'PM-SHARED', name: '같은 미터' }],
        undefined,
      ),
    ).toBe(1);
    const restored = simStore.getState().injections.get(device.id)!;
    expect(restored).toMatchObject({ volt: { fromV: 220.9, targetV: 230 }, alarms: [3] });
    expect(restored.startAt).toBe(Date.parse(base.reported.appliedAt));
    await clearTwin(restored, 1);
    expect(bodies).toEqual([{ reset: true }]);
    expect(simStore.getState().injections.has(device.id)).toBe(false);
  });

  it('C4 comm: 예외 시험은 통신 고장만 보내고, 걸린 고장을 적용 중인 설정으로 남긴다', async () => {
    const bodies: unknown[] = [];
    const base = ex.C4.response;
    const normal = {
      desired: { ...base.desired, volt: 220.9, alarmBits: 0, rampMs: 0 },
      reported: base.reported,
    };
    let comm = 'normal';
    server.use(
      http.put('*/api/v1/twin/:id', async ({ request }) => {
        const body = (await request.json()) as { comm?: string };
        bodies.push(body);
        comm = body.comm ?? comm;
        return HttpResponse.json({
          desired: { ...normal.desired, comm },
          reported: { ...normal.reported, comm },
        });
      }),
    );
    const applied = await setMeterComm(device, 'no_response', 5);
    expect(bodies[0]).toEqual({ comm: 'no_response' });
    expect(applied).toMatchObject({ comm: 'no_response', volt: null, alarms: [] });
    expect(applied?.summary).toMatch(/네트워크 오류/);
    expect(simStore.getState().injections.get(device.id)?.comm).toBe('no_response');
    expect(await setMeterComm(device, 'normal', 6)).toBeNull();
    expect(simStore.getState().injections.has(device.id)).toBe(false);
  });

  it('C4 comm: 서버가 다른 통신 상태를 돌려주면 형식 오류로 멈춘다', async () => {
    server.use(
      http.put('*/api/v1/twin/:id', () =>
        HttpResponse.json({
          ...ex.C4.response,
          desired: { ...ex.C4.response.desired, comm: 'normal' },
        }),
      ),
    );
    await expect(setMeterComm(device, 'no_data', 1)).rejects.toMatchObject({ kind: 'format' });
  });

  it('alarm bits ↔ 30527 mask', () => {
    expect(bitsToMask([3])).toBe(8);
    expect(bitsToMask([0, 15])).toBe(32769);
    expect(maskToBits(0x58)).toEqual([3, 4, 6]);
  });

  it('C5: 계약 고장 종류를 보내고, 접수한 시험을 진행 중으로 기록한다', async () => {
    let body: unknown = null;
    let key: string | null = null;
    server.use(
      http.post('*/api/v1/devices/:id/faults', async ({ request }) => {
        body = await request.json();
        key = request.headers.get('Idempotency-Key');
        return HttpResponse.json(ex.C5.response, { status: 202 });
      }),
    );
    const job = await startFault(device, 'WORD_ORDER', 0);
    expect(body).toEqual({ type: 'word_swap' });
    expect(key).toBeTruthy();
    expect(job).toMatchObject({ jobId: ex.C5.response.jobId, status: 'RUNNING' });
    expect(simStore.getState().jobs[0]).toMatchObject({ jobId: job.jobId, status: 'RUNNING' });
  });
});
