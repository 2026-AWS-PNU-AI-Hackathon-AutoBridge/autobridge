// 가상 미터 시연의 빠른 시나리오와 C4 설정 만들기.

import { twinSummary } from '../../simulation/sim-service';
import type { FaultType, Injection } from '../../simulation/sim-types';
import type { DeviceReading, DeviceSummary } from '../../types';

export type Scenario =
  | {
      id: string;
      kind: 'volt';
      title: string;
      desc: string;
      deviceId: string;
      ratio: number;
      rampMs: number;
    }
  | { id: string; kind: 'alarms'; title: string; desc: string; deviceId: string; bits: number[] }
  | { id: string; kind: 'fault'; title: string; desc: string; deviceId: string; fault: FaultType };

export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'volt-rise',
    kind: 'volt',
    title: '전압 상승 → 경보 → 값 이상',
    desc: '서버 가상 미터의 전압을 30초 동안 25% 올립니다. 상태는 서버 판정을 따릅니다.',
    deviceId: '',
    ratio: 1.25,
    rampMs: 30_000,
  },
  {
    id: 'alarm',
    kind: 'alarms',
    title: '알람 비트 3 켜기',
    desc: '알람 레지스터(30527번)의 비트 3(역률 경보)을 켭니다. 서버가 경보로 판정합니다.',
    deviceId: '',
    bits: [3],
  },
  {
    id: 'fault-scale',
    kind: 'fault',
    title: '고장 주입 시험: 배율',
    desc: '잘못된 배율을 넣은 시험 작업을 만들어 독립 시험이 검출하는지 봅니다.',
    deviceId: '',
    fault: 'SCALE',
  },
  {
    id: 'fault-word',
    kind: 'fault',
    title: '고장 주입 시험: 워드 순서',
    desc: '32비트 워드 순서 오류를 주입한 시험 작업입니다.',
    deviceId: '',
    fault: 'WORD_ORDER',
  },
];

export function meterVoltage(r: DeviceReading | null | undefined): number | null {
  return r?.kind === 'power-meter' ? r.voltageV : null;
}

export function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** 시연 조작을 할 수 있는 설비(통신 끊김이 아님) */
export function usable(d: DeviceSummary): boolean {
  return d.status !== 'offline';
}

/** C4 설정 객체를 만든다. 실패하면 사유 문자열을 돌려준다. */
export function buildTwin(
  device: DeviceSummary,
  reading: DeviceReading | null | undefined,
  opts: { targetV: number | null; rampMs: number; alarms: number[] },
  now: number,
): Injection | string {
  let volt: Injection['volt'] = null;
  if (opts.targetV !== null) {
    const fromV = meterVoltage(reading);
    if (fromV === null || fromV <= 0)
      return '현재 전압을 알 수 없어 전압을 바꿀 수 없습니다. 측정값을 받은 뒤 다시 시도하세요.';
    if (!Number.isFinite(opts.targetV) || opts.targetV < 0 || opts.targetV > 1000)
      return '전압은 0~1,000 V 사이여야 합니다.';
    volt = { fromV, targetV: opts.targetV, rampMs: opts.rampMs };
  }
  const alarms = [...new Set(opts.alarms)]
    .filter((b) => Number.isInteger(b) && b >= 0 && b <= 15)
    .sort((a, b) => a - b);
  if (!volt && alarms.length === 0) return '전압이나 알람 비트 중 하나는 설정해야 합니다.';
  return {
    deviceId: device.id,
    deviceName: device.name,
    startAt: now,
    volt,
    alarms,
    comm: 'normal',
    summary: twinSummary(volt, alarms),
  };
}
