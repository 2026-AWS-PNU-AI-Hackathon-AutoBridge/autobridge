// 화면 계산용 순수 함수. 값이 없는(null) 설비는 빼고, 몇 대로 계산했는지 함께 돌려준다.

import type { AlarmItem } from './dashboard-types';
import type { DeviceStatus, DeviceSummary, DeviceWithReading, MeterReading } from './types';

type Aggregate = { value: number | null; used: number; total: number };

function meterValues(
  items: readonly DeviceWithReading[],
  pick: (r: MeterReading) => number | null,
) {
  const meters = items.filter((d) => d.kind === 'power-meter');
  const values = meters
    .map((d) => (d.reading?.kind === 'power-meter' ? pick(d.reading) : null))
    .filter((v): v is number => v !== null);
  return { values, total: meters.length };
}

function roundTo(v: number, digits: number): number {
  const p = 10 ** digits;
  return Math.round(v * p) / p;
}

function sumMeters(
  items: readonly DeviceWithReading[],
  pick: (r: MeterReading) => number | null,
  digits = 2,
): Aggregate {
  const { values, total } = meterValues(items, pick);
  return {
    value: values.length
      ? roundTo(
          values.reduce((a, b) => a + b, 0),
          digits,
        )
      : null,
    used: values.length,
    total,
  };
}

export function floorPowerKw(items: readonly DeviceWithReading[], floorId: string): Aggregate {
  return sumMeters(
    items.filter((d) => d.floorId === floorId),
    (r) => r.powerKw,
  );
}

export function buildingPowerKw(items: readonly DeviceWithReading[]): Aggregate {
  return sumMeters(items, (r) => r.powerKw);
}

export function buildingEnergyKwh(items: readonly DeviceWithReading[]): Aggregate {
  return sumMeters(items, (r) => r.energyKwh, 1);
}

/**
 * 전압 범위. 3상(380V)과 단상(220V) 미터가 섞여 있어 평균은 실제로 없는 값이 되므로
 * 최저~최고로 보여 준다.
 */
export function voltageRange(items: readonly DeviceWithReading[]): {
  min: number | null;
  max: number | null;
  used: number;
  total: number;
} {
  const { values, total } = meterValues(items, (r) => r.voltageV);
  if (values.length === 0) return { min: null, max: null, used: 0, total };
  return { min: Math.min(...values), max: Math.max(...values), used: values.length, total };
}

/** 설비의 대표값: 전력미터 순시 전력(kW) */
export function primaryValue(d: DeviceWithReading): number | null {
  return d.reading?.powerKw ?? null;
}

const ALARM_RANK: Record<AlarmItem['status'], number> = { fault: 0, warning: 1, offline: 2 };

/**
 * C1 상태로 경보 목록을 만든다. 같은 설비가 같은 상태로 이어지면
 * 처음 본 시각과 확인 표시를 이어받고, 상태가 바뀌면 새 항목으로 본다.
 */
/**
 * C1 설비 상태 → 경보 목록. 확인 여부는 서버 기록(C1 alarmAck)을 따른다:
 * 화면을 처음 열 때(initial)는 남아 있는 확인 기록을 그대로 믿고, 열어 둔 사이 새로 생긴 경보는
 * 그 뒤에 확인한 기록(alarmAck.at ≥ 처음 본 시각)이 있어야 확인함이다.
 */
export function deriveAlarms(
  devices: readonly DeviceSummary[],
  prev: readonly AlarmItem[],
  now: string,
  initial = false,
): AlarmItem[] {
  const prevById = new Map(prev.map((a) => [a.deviceId, a]));
  const alarms: AlarmItem[] = [];
  for (const d of devices) {
    if (d.status === 'normal') continue;
    const status = d.status as Exclude<DeviceStatus, 'normal'>;
    const before = prevById.get(d.id);
    const same = before && before.status === status;
    const firstSeenAt = same ? before.firstSeenAt : now;
    const ack = d.alarmAck ?? (same ? before.ack : null);
    const ackAfter = !!ack && Date.parse(ack.at) >= Date.parse(firstSeenAt);
    alarms.push({
      deviceId: d.id,
      deviceName: d.name,
      floorId: d.floorId,
      location: d.location,
      status,
      firstSeenAt,
      acknowledged: (same && before.acknowledged) || ackAfter || (initial && !!ack),
      ack,
    });
  }
  return alarms.sort(
    (a, b) =>
      Number(a.acknowledged) - Number(b.acknowledged) ||
      ALARM_RANK[a.status] - ALARM_RANK[b.status] ||
      a.floorId.localeCompare(b.floorId) ||
      a.deviceId.localeCompare(b.deviceId),
  );
}
