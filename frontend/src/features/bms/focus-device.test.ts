import { describe, expect, it } from 'vitest';
import { focusStep } from './focus-device';
import type { DeviceSummary } from './types';

const dev = (id: string, floorId: string): DeviceSummary => ({
  id,
  name: id,
  kind: 'power-meter',
  floorId,
  location: '',
  status: 'normal',
});

describe('설비 링크(?device=&floor=) 처리', () => {
  it('C1에 있는 설비는 C1의 층으로 상세를 연다(링크의 층보다 C1이 우선)', () => {
    expect(
      focusStep([dev('dev_1', '2F')], { deviceId: 'dev_1', floorId: '3F', floorOpened: false }),
    ).toEqual({ kind: 'detail', deviceId: 'dev_1', floorId: '2F' });
  });

  it('아직 C1에 없으면 링크의 층만 한 번 열고 기다린다', () => {
    const want = { deviceId: 'dev_new', floorId: '3F', floorOpened: false };
    expect(focusStep([dev('dev_1', '2F')], want)).toEqual({ kind: 'floor', floorId: '3F' });
    expect(focusStep([dev('dev_1', '2F')], { ...want, floorOpened: true })).toEqual({
      kind: 'wait',
    });
    // 다음 C1 갱신에 나타나면 상세를 연다
    expect(focusStep([dev('dev_new', '3F')], { ...want, floorOpened: true })).toMatchObject({
      kind: 'detail',
    });
  });

  it('층이 없는 링크는 기다리기만 한다', () => {
    expect(focusStep([], { deviceId: 'x', floorId: '', floorOpened: false })).toEqual({
      kind: 'wait',
    });
  });
});
