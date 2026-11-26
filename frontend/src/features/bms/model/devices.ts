// 설비 계약 응답 → 화면 모델: C1 설비 목록 · C2 최신 값 · C3 기록 · E7 경보 확인.

import { DEVICE_STATUSES, type ApiDeviceStatus } from '@/shared/lib/status';
import type { Schema } from '@/types/api';
import type { HistoryPoint, ReadingSample } from '../dashboard-types';
import type {
  AlarmAck,
  DevicePosition,
  DeviceStatus,
  DeviceSummary,
  DeviceWithReading,
  MeterReading,
} from '../types';
import { formatError, known } from './check';

/** C1 status → 화면 상태. delayed(수신 지연)는 신선도 표시가 따로 알린다 */
const DEVICE_STATUS: Record<ApiDeviceStatus, DeviceStatus> = {
  online: 'normal',
  delayed: 'normal',
  alarm: 'warning',
  offline: 'offline',
};

/** 평면 위치 x · y는 0~1 비율이다. 범위를 벗어나면 핀을 그릴 수 없으니 형식 오류 */
function position(v: DevicePosition, what: string): DevicePosition {
  if (v.x < 0 || v.x > 1 || v.y < 0 || v.y > 1)
    throw formatError(`${what} location의 x · y는 0~1이어야 합니다.`);
  return { floor: v.floor, x: v.x, y: v.y };
}

/** C1 설비 한 대. 계약의 설비는 모두 전력미터다 */
export function deviceFromApi(item: Schema<'Device'>, index = 0): DeviceSummary {
  const what = `설비 목록(C1) ${index + 1}번째 항목`;
  const maker = [item.vendor, item.model].filter(Boolean).join(' ');
  return {
    id: item.deviceId,
    name: item.name || item.deviceId,
    kind: 'power-meter',
    floorId: item.floor || '',
    location: maker || item.site || '',
    status: DEVICE_STATUS[known(DEVICE_STATUSES, item.status, `${what} status`)],
    position: item.location ? position(item.location, what) : null,
    alarmAck: item.alarmAck ?? null,
  };
}

/** C1 설비 목록 */
export function devicesFromApi(list: Schema<'DeviceList'>): DeviceSummary[] {
  return list.items.map(deviceFromApi);
}

/** 값을 아직 받지 못한 전력미터 판독값(C2 404 = 측정 전, 통신 끊김) */
export function emptyReading(measuredAt: string | null = null): MeterReading {
  return {
    kind: 'power-meter',
    voltageV: null,
    currentA: null,
    powerKw: null,
    energyKwh: null,
    measuredAt,
  };
}

/**
 * C2 최신 값. status(ok · out_of_range)는 게이트웨이의 값 판정이라 값을 그대로 보인다.
 * 설비가 끊겼는지는 C1 status(offline)가 알리고, 화면은 그 상태로 카드 · 핀을 "통신 끊김"으로 그린다.
 */
export function readingFromApi(reading: Schema<'Reading'>): MeterReading {
  return {
    kind: 'power-meter',
    voltageV: reading.volt,
    currentA: reading.curr,
    powerKw: reading.powerKw,
    energyKwh: reading.energyKwh,
    measuredAt: reading.ts || null,
  };
}

/** 설비 목록에 판독값을 붙인다. 아직 받지 못한 설비는 reading이 null이다 */
export function withReadings(
  devices: readonly DeviceSummary[],
  readings: ReadonlyMap<string, MeterReading>,
): DeviceWithReading[] {
  return devices.map((d) => ({ ...d, reading: readings.get(d.id) ?? null }));
}

/** C3 기록: series = [epoch ms, 값] 쌍 */
export function historyFromApi(history: Schema<'History'>): {
  unit: string;
  points: HistoryPoint[];
} {
  const points = history.series.map(([t, v], i): HistoryPoint => {
    if (t === undefined || v === undefined)
      throw formatError(`그래프 기록(C3) ${i + 1}번째 값이 [시각, 숫자] 쌍이 아닙니다.`);
    return { t, v };
  });
  return { unit: history.unit, points };
}

/**
 * 전압 · 전류 · 전력 · 누적 전력량 기록(C3 네 개)을 시각별 판독값으로 합친다.
 * 설비 상세 그래프를 처음 채울 때 쓴다.
 */
export function samplesFromHistory(series: {
  volt: readonly HistoryPoint[];
  curr: readonly HistoryPoint[];
  power: readonly HistoryPoint[];
  energy: readonly HistoryPoint[];
}): ReadingSample[] {
  type Row = Pick<MeterReading, 'voltageV' | 'currentA' | 'powerKw' | 'energyKwh'>;
  const byT = new Map<number, Row>();
  const put = (points: readonly HistoryPoint[], key: keyof Row) => {
    for (const { t, v } of points) {
      const row = byT.get(t) ?? { voltageV: null, currentA: null, powerKw: null, energyKwh: null };
      row[key] = v;
      byT.set(t, row);
    }
  };
  put(series.volt, 'voltageV');
  put(series.curr, 'currentA');
  put(series.power, 'powerKw');
  put(series.energy, 'energyKwh');
  return [...byT.entries()]
    .sort(([a], [b]) => a - b)
    .map(([t, row]) => ({
      t,
      reading: { kind: 'power-meter', ...row, measuredAt: new Date(t).toISOString() },
    }));
}

/** E7 경보 확인 결과 */
export function alarmAckFromApi(result: Schema<'AlarmAckResult'>): AlarmAck {
  return { by: result.alarmAck.by, at: result.alarmAck.at, note: result.alarmAck.note ?? null };
}
