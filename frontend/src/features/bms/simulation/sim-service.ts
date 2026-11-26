// 가상 미터 시연: C4 가상 미터 조작 · C5 고장 주입 시험을 서버로 보내고(api/bms.ts) 응답을 model/twin.ts로 바꾼다.
// C4는 전압 · 알람 비트(30527번 칸) · 램프 · 통신 고장(comm)을 서버 가상 미터에 쓰고, 복구는 reset:true,
// 새로고침 뒤에는 C7로 다시 읽는다. C5 결과는 hooks/useFaultJobPolling이 A5로 2초마다 확인한다.

import { getTwin, postDeviceFault, putTwin, type MeterComm } from '@/features/bms/api/bms';
import { ApiError } from '@/shared/api/errors';
import { twinFromApi, type TwinView } from '../model/twin';
import { simStore } from './sim-store';
import type { FaultJob, FaultType, Injection } from './sim-types';
import { COMM_LABEL } from './sim-types';

/** 켠 알람 비트 번호(0~15) → 30527번 칸 값 */
export function bitsToMask(bits: readonly number[]): number {
  return bits.reduce((mask, b) => mask | (1 << b), 0);
}

/** 30527번 칸 값 → 켠 비트 번호(작은 순) */
export function maskToBits(mask: number): number[] {
  return Array.from({ length: 16 }, (_, i) => i).filter((b) => (mask >> b) & 1);
}

const fmtV = (v: number) => (Math.round(v * 10) / 10).toLocaleString('ko-KR');

/** 사람이 읽는 설정 요약 */
export function twinSummary(
  volt: Injection['volt'],
  alarms: readonly number[],
  comm: MeterComm = 'normal',
): string {
  const parts: string[] = [];
  if (volt)
    parts.push(
      `전압 ${fmtV(volt.fromV)} → ${fmtV(volt.targetV)} V${volt.rampMs > 0 ? ` (${volt.rampMs / 1000}초 램프)` : ''}`,
    );
  if (alarms.length) parts.push(`알람 비트 [${alarms.join(', ')}]`);
  if (comm !== 'normal') parts.push(`통신 ${COMM_LABEL[comm].name}`);
  return parts.join(' · ');
}

/**
 * 서버 가상 미터 상태(C4 · C7) → 적용 중인 설정. 기준 전압과 같고 알람 비트가 0이고 통신이 정상이면 null(설정 없음).
 * fallbackFromV는 서버가 기준 전압(reported.baseVolt)을 아직 모를 때 쓰는 원래 전압.
 */
function injectionFromTwin(
  device: { id: string; name: string },
  twin: TwinView,
  startAt: number,
  fallbackFromV: number | null = null,
): Injection | null {
  const base = twin.reported?.baseVolt ?? fallbackFromV;
  const alarms = maskToBits(twin.desiredBits);
  const changed = base !== null && Math.abs(twin.desiredVolt - base) >= 0.05;
  if (!changed && alarms.length === 0 && twin.comm === 'normal') return null;
  const volt = changed ? { fromV: base, targetV: twin.desiredVolt, rampMs: twin.rampMs } : null;
  return {
    deviceId: device.id,
    deviceName: device.name,
    startAt,
    volt,
    alarms,
    comm: twin.comm,
    summary: twinSummary(volt, alarms, twin.comm),
  };
}

/**
 * C4 가상 미터 조작(계약 TwinUpdate): volt = 목표 전압(전압을 바꾸지 않으면 null = 지금 목표 유지),
 * alarmBits = 켠 비트 전체(없으면 0), rampMs. 통신 상태(comm)는 보내지 않아 그대로 둔다.
 * 기록은 서버가 적은 값(desired · reported.baseVolt) 그대로 남긴다.
 */
export async function applyTwin(injection: Injection): Promise<Injection> {
  const twin = twinFromApi(
    await putTwin(injection.deviceId, {
      volt: injection.volt ? injection.volt.targetV : null,
      alarmBits: bitsToMask(injection.alarms),
      rampMs: injection.volt?.rampMs ?? 0,
    }),
  );
  const device = { id: injection.deviceId, name: injection.deviceName };
  const applied = injectionFromTwin(device, twin, injection.startAt, injection.volt?.fromV ?? null);
  if (!applied) {
    // 서버 기준으로 원래 값과 같다 — 적용 중인 설정에서 뺀다
    simStore.clear(injection.deviceId, injection.startAt);
    return { ...injection, volt: null, alarms: [], comm: 'normal', summary: '원래 값과 같음' };
  }
  simStore.applyTwin(applied);
  return applied;
}

/**
 * 예외 시험: 가상 미터에 통신 고장을 건다(C4 comm). 전압 · 알람 비트는 그대로 둔다.
 * no_response = 미터가 게이트웨이 제한(1초)보다 늦게 답해 값이 오지 않음, no_data = 측정 칸을 모두 0으로 보냄.
 * 돌려준 값 = 서버 기준 적용 중인 설정(정상으로 돌아왔으면 null).
 */
export async function setMeterComm(
  device: { id: string; name: string },
  comm: MeterComm,
  now: number,
): Promise<Injection | null> {
  const twin = twinFromApi(await putTwin(device.id, { comm }));
  if (twin.comm !== comm) {
    throw new ApiError({
      kind: 'format',
      message: '가상 미터 통신 상태가 바뀌지 않았습니다. 다시 시도해 주세요.',
      detail: `C4 comm: 요청 ${comm}, 응답 ${twin.comm}`,
    });
  }
  const applied = injectionFromTwin(device, twin, now);
  if (applied) simStore.applyTwin(applied);
  else simStore.clear(device.id, now);
  return applied;
}

/** C4 설정 복구: reset:true(기준 전압 · 알람 비트 0 · 통신 정상)를 보낸다 */
export async function clearTwin(injection: Injection, now: number): Promise<void> {
  const twin = twinFromApi(await putTwin(injection.deviceId, { reset: true }));
  if (twin.desiredBits !== 0) {
    throw new ApiError({
      kind: 'format',
      message: '가상 미터가 원래 값으로 돌아가지 않았습니다. 다시 시도해 주세요.',
      detail: `C4 reset: alarmBits ${twin.desiredBits}`,
    });
  }
  simStore.clear(injection.deviceId, now);
}

/** 모든 C4 설정 복구. 한 대씩 reset하고, 실패하면 거기서 멈춘다(되돌린 것만 기록에서 빠짐) */
export async function clearAllTwins(now: number): Promise<void> {
  for (const injection of [...simStore.getState().injections.values()]) {
    await clearTwin(injection, now);
  }
}

/**
 * 새로고침 뒤 적용 중인 설정을 서버(C7)에서 다시 읽는다. 가상 미터가 아닌 설비(409)는 건너뛴다.
 * 돌려준 값 = 서버에서 찾은 설정 수.
 */
export async function syncTwins(
  devices: readonly { id: string; name: string }[],
  signal?: AbortSignal,
): Promise<number> {
  const found: Injection[] = [];
  for (const device of devices) {
    let twin: TwinView;
    try {
      twin = twinFromApi(await getTwin(device.id, signal), '가상 미터 상태(C7)');
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) continue; // 가상 미터가 아님 · 아직 값 없음
      throw error;
    }
    // 기준 전압(reported.baseVolt)을 모르면 C4로 바꾼 설정인지 알 수 없고 reset도 못 한다(서버 409) — 목록에 넣지 않음.
    // (로컬 '*'처럼 여러 설비가 가상 미터 하나를 보면, 바꾸지 않은 설비의 C7은 측정값을 목표로 보여 준다)
    if (twin.reported?.baseVolt == null) continue;
    const at = Date.parse(twin.reported?.appliedAt ?? '');
    const injection = injectionFromTwin(device, twin, Number.isFinite(at) ? at : Date.now());
    if (injection) found.push(injection);
  }
  simStore.restore(found);
  return found.length;
}

/** C5 고장 주입 시험. 202 jobId를 받아 작업 목록에 넣는다(결과는 useFaultJobPolling이 A5로 기다린다) */
export async function startFault(
  device: { id: string; name: string },
  type: FaultType,
  now: number,
): Promise<FaultJob> {
  const { jobId } = await postDeviceFault(device.id, type);
  const job = simStore.addFault({
    jobId,
    deviceId: device.id,
    deviceName: device.name,
    type,
    startedAt: now,
    finishedAt: null,
    status: 'RUNNING',
    resultText: null,
  });
  return job;
}
