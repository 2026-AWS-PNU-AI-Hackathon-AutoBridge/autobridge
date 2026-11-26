import { DEVICE_STATUSES, type ApiDeviceStatus } from '@/shared/lib/status';
import { describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import { ApiError } from '@/shared/api/errors';
import type { Schema } from '@/types/api';
import {
  deviceFromApi,
  devicesFromApi,
  historyFromApi,
  readingFromApi,
  samplesFromHistory,
  withReadings,
} from './devices';
import { twinFromApi } from './twin';

const ex = examples.public;
const C1 = ex.C1.response as Schema<'DeviceList'>;
const C2 = ex.C2.response as Schema<'Reading'>;
const C4 = ex.C4.response as Schema<'TwinState'>;
const device = C1.items[0]!;

describe('계약 응답 → BMS 화면 모델 (C1 · C2 · C3 · C4)', () => {
  it('C1 설비는 전력미터이고, 제조사 · 모델을 위치 줄에, 저장된 평면 위치 · 경보 확인을 그대로 둔다', () => {
    expect(devicesFromApi(C1)).toEqual([
      {
        id: 'dev_01JD3S1A2B3C4D5E6F7G8H9J0K',
        name: 'PM-01',
        kind: 'power-meter',
        floorId: '3F',
        location: 'LS ELECTRIC GIMAC1000',
        status: 'normal',
        position: { floor: '3F', x: 0.42, y: 0.61 },
        alarmAck: device.alarmAck,
      },
    ]);
    const status = (s: ApiDeviceStatus) => deviceFromApi({ ...device, status: s }).status;
    expect(DEVICE_STATUSES.map(status)).toEqual(['normal', 'normal', 'warning', 'offline']);
    // 이름이 비면 ID, 위치 · 경보 확인이 없으면 null
    expect(
      deviceFromApi({
        ...device,
        name: '',
        vendor: '',
        model: '',
        location: null,
        alarmAck: undefined,
      }),
    ).toMatchObject({ name: device.deviceId, location: 'main', position: null, alarmAck: null });
  });

  it('C1의 모르는 상태 · 범위를 벗어난 위치는 형식 오류', () => {
    expect(() => deviceFromApi({ ...device, status: 'ALARM' as never })).toThrow(ApiError);
    expect(() => deviceFromApi({ ...device, location: { floor: '3F', x: 1.2, y: 0 } })).toThrow(
      ApiError,
    );
  });

  it('C2 최신 값: 판정(ok · out_of_range)과 상관없이 값을 그대로 둔다', () => {
    expect(readingFromApi(C2)).toEqual({
      kind: 'power-meter',
      voltageV: 220.9,
      currentA: 12.9,
      powerKw: 2.71,
      energyKwh: 1285,
      measuredAt: '2026-11-21T05:03:01Z',
    });
    expect(readingFromApi({ ...C2, status: 'out_of_range' }).powerKw).toBe(2.71);
    const items = withReadings(
      devicesFromApi(C1),
      new Map([[device.deviceId, readingFromApi(C2)]]),
    );
    expect(items[0]?.reading?.powerKw).toBe(2.71);
    expect(withReadings(devicesFromApi(C1), new Map())[0]?.reading).toBeNull();
  });

  it('C3 기록은 그래프 점이 되고, 네 항목을 시각별 판독값으로 합친다', () => {
    const history = historyFromApi(ex.C3.response as Schema<'History'>);
    expect(history).toEqual({
      unit: 'V',
      points: [
        { t: 1763701371000, v: 220.8 },
        { t: 1763701372000, v: 220.9 },
        { t: 1763701373000, v: 221.0 },
      ],
    });
    const samples = samplesFromHistory({
      volt: history.points,
      curr: history.points.slice(0, 1),
      power: [],
      energy: [],
    });
    expect(samples).toHaveLength(3);
    expect(samples[0]).toEqual({
      t: 1763701371000,
      reading: {
        kind: 'power-meter',
        voltageV: 220.8,
        currentA: 220.8,
        powerKw: null,
        energyKwh: null,
        measuredAt: new Date(1763701371000).toISOString(),
      },
    });
    expect(() =>
      historyFromApi({ ...(ex.C3.response as Schema<'History'>), series: [[1]] }),
    ).toThrow(ApiError);
  });

  it('C4 가상 미터 상태: 서버가 적은 목표 전압 · 비트 · 통신 고장을 읽는다', () => {
    expect(twinFromApi(C4)).toEqual({
      desiredVolt: 230,
      desiredBits: 8,
      rampMs: 5000,
      comm: 'normal',
      reported: {
        volt: 224.6,
        alarmBits: 8,
        baseVolt: 220.9,
        appliedAt: '2026-11-21T05:10:03Z',
        comm: null,
      },
    });
    const broken: Schema<'TwinState'> = {
      desired: { ...C4.desired, comm: 'no_response' },
      reported: { ...C4.reported!, comm: 'no_response' },
    };
    expect(twinFromApi(broken)).toMatchObject({
      comm: 'no_response',
      reported: { comm: 'no_response' },
    });
    expect(() =>
      twinFromApi({ ...broken, reported: { ...broken.reported!, comm: 'off' } }),
    ).toThrow(ApiError);
    // alarmBits가 없으면 alarms에서 비트를 만들고, reported는 null일 수 있다
    const { alarmBits: _bits, rampMs: _ramp, ...old } = C4.desired;
    expect(twinFromApi({ desired: old, reported: null })).toEqual({
      desiredVolt: 230,
      desiredBits: 8,
      rampMs: 0,
      comm: 'normal',
      reported: null,
    });
    expect(() => twinFromApi({ ...C4, desired: { ...C4.desired, alarmBits: 1.5 } })).toThrow(
      ApiError,
    );
  });
});
