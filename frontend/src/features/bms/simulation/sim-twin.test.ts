import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import { server } from '@tests/msw/server';
import { applyTwin, clearAllTwins, clearTwin } from './sim-service';
import { simStore } from './sim-store';
import type { Injection } from './sim-types';

const C4 = examples.public.C4.response;
const inj = (id: string, fromV: number, targetV: number, rampMs = 0): Injection => ({
  deviceId: id,
  deviceName: id,
  startAt: 0,
  volt: { fromV, targetV, rampMs },
  alarms: [],
  comm: 'normal',
  summary: 'test',
});

/**
 * 계약 C4처럼 동작하는 가짜 서버: volt null이면 목표 유지, alarmBits null이면 유지,
 * reset이면 기준 전압(baseVolt) · 비트 0. 보낸 본문을 모은다. write로 서버가 적는 전압을 바꿀 수 있다.
 */
function twinServer(base = 220, write: (volt: number) => number = (v) => v) {
  const sent: unknown[] = [];
  let volt = base;
  let bits = 0;
  server.use(
    http.put('*/api/v1/twin/:id', async ({ request }) => {
      const body = (await request.json()) as {
        volt?: number | null;
        alarmBits?: number | null;
        rampMs?: number | null;
        reset?: boolean;
      };
      sent.push(body);
      if (body.reset) {
        volt = base;
        bits = 0;
      } else {
        if (body.volt != null) volt = write(body.volt);
        if (body.alarmBits != null) bits = body.alarmBits;
      }
      const alarms = { pf: !!(bits & 8), freq: !!(bits & 16), thd: !!(bits & 64) };
      return HttpResponse.json({
        desired: { volt, alarms, alarmBits: bits, rampMs: body.rampMs ?? 0 },
        reported: { ...C4.reported, volt, alarms, alarmBits: bits, baseVolt: base },
      });
    }),
  );
  return sent;
}

describe('C4: what the panel records matches what was sent', () => {
  beforeEach(() => simStore.clearAll(0));

  it('records the server-written state: voltage, ramp and alarm bits', async () => {
    twinServer(220, () => 230);
    const applied = await applyTwin(inj('PM-A', 220, 231));
    expect(applied.volt?.targetV).toBe(230);
    expect(applied.summary).toBe('전압 220 → 230 V');
    expect(simStore.getState().injections.get('PM-A')?.summary).toBe(applied.summary);
    const ramped = await applyTwin({ ...inj('PM-B', 220, 240, 30_000), alarms: [3, 4] });
    expect(ramped.summary).toBe('전압 220 → 230 V (30초 램프) · 알람 비트 [3, 4]');
    expect(simStore.getState().injections.has('PM-B')).toBe(true);
  });

  it('restore sends reset:true and clears the record only after the server agrees', async () => {
    const sent = twinServer();
    await applyTwin(inj('PM-A', 220, 250));
    await clearTwin(simStore.getState().injections.get('PM-A')!, 1);
    expect(sent).toEqual([{ volt: 250, alarmBits: 0, rampMs: 0 }, { reset: true }]);
    expect(simStore.getState().injections.has('PM-A')).toBe(false);
  });

  it('a value equal to the base is not kept as an active setting', async () => {
    twinServer(220);
    await applyTwin(inj('PM-A', 220, 220));
    expect(simStore.getState().injections.has('PM-A')).toBe(false);
  });

  it('keeps the record when the server fails', async () => {
    twinServer();
    await applyTwin(inj('PM-A', 220, 250));
    server.use(http.put('*/api/v1/twin/:id', () => new HttpResponse(null, { status: 500 })));
    await expect(clearAllTwins(1)).rejects.toMatchObject({ kind: 'http', status: 500 });
    expect(simStore.getState().injections.has('PM-A')).toBe(true);
  });

  it('restore-all resets each device', async () => {
    const sent = twinServer();
    await applyTwin(inj('PM-A', 220, 250));
    await applyTwin(inj('PM-B', 220, 251));
    sent.length = 0;
    await clearAllTwins(1);
    expect(sent).toEqual([{ reset: true }, { reset: true }]);
    expect(simStore.getState().injections.size).toBe(0);
  });
});
