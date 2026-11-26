import { describe, expect, it } from 'vitest';
import { savedSpot } from './floor-layouts';
import { deriveAlarms } from './selectors';
import type { DeviceSummary } from './types';

const device = (over: Partial<DeviceSummary> = {}): DeviceSummary => ({
  id: 'dev_1',
  name: 'PM-01',
  kind: 'power-meter',
  floorId: '3F',
  location: '',
  status: 'warning',
  ...over,
});
const ack = { by: 'usr_1', at: '2026-11-21T05:25:00Z', note: null };

describe('경보 확인은 서버 기록(C1 alarmAck)을 따른다', () => {
  it('처음 열 때는 남아 있는 확인 기록을 그대로 믿는다', () => {
    const [a] = deriveAlarms([device({ alarmAck: ack })], [], '2026-11-21T06:00:00Z', true);
    expect(a).toMatchObject({ acknowledged: true, ack });
  });

  it('열어 둔 사이 새로 생긴 경보는 그 뒤의 확인 기록이 있어야 확인함이다', () => {
    const later = '2026-11-21T06:00:00Z';
    expect(deriveAlarms([device({ alarmAck: ack })], [], later)[0].acknowledged).toBe(false);
    const prev = deriveAlarms([device()], [], later);
    const after = { ...ack, at: '2026-11-21T06:01:00Z' };
    expect(deriveAlarms([device({ alarmAck: after })], prev, later)[0].acknowledged).toBe(true);
  });

  it('상태가 바뀌면(경보 → 값 이상) 다시 확인해야 한다', () => {
    const at = '2026-11-21T06:00:00Z';
    const prev = deriveAlarms([device({ alarmAck: ack })], [], at, true);
    const next = deriveAlarms(
      [device({ status: 'fault', alarmAck: ack })],
      prev,
      '2026-11-21T06:05:00Z',
    );
    expect(next[0].acknowledged).toBe(false);
  });
});

describe('저장된 평면 위치(C1 location, 0~1) → 평면 좌표(0~100)', () => {
  it('같은 층이면 쓰고, 없거나 다른 층이면 자동 배치로 넘긴다', () => {
    expect(savedSpot(device({ position: { floor: '3F', x: 0.42, y: 0.61 } }), '3F')).toEqual({
      x: 42,
      y: 61,
    });
    expect(savedSpot(device({ position: { floor: '2F', x: 0.4, y: 0.6 } }), '3F')).toBeNull();
    expect(savedSpot(device(), '3F')).toBeNull();
    expect(savedSpot(undefined, '3F')).toBeNull();
  });
});
