import { describe, expect, it } from 'vitest';
import {
  bmsDeviceHref,
  isPlacementDraft,
  readBmsPlacement,
  readDevicePlacement,
  writeBmsPlacement,
  writeDevicePlacement,
} from './devicePlacement';

const DRAFT = {
  jobId: 'job_1',
  deviceId: 'dev_1',
  deviceName: '미터',
  floor: '3F',
  pointLabels: ['전압'],
  x: 40,
  y: null,
};

describe('bmsDeviceHref', () => {
  it('설비 ID와 층으로 BMS 설비 링크를 만든다', () => {
    expect(bmsDeviceHref('dev_01', '3F')).toBe('/bms?device=dev_01&floor=3F');
    expect(bmsDeviceHref('dev 01')).toBe('/bms?device=dev+01');
  });

  it('설비 ID가 없으면 BMS 첫 화면', () => {
    expect(bmsDeviceHref(null, '3F')).toBe('/bms');
    expect(bmsDeviceHref(undefined)).toBe('/bms');
  });
});

describe('위치 초안 저장소', () => {
  it('저장한 초안을 그대로 꺼낸다', () => {
    writeDevicePlacement(DRAFT);
    writeBmsPlacement(DRAFT);
    expect(readDevicePlacement('job_1')).toEqual(DRAFT);
    expect(readBmsPlacement('dev_1')).toEqual(DRAFT);
    sessionStorage.clear();
  });

  it('모양이 틀리거나 JSON이 아닌 값은 버린다', () => {
    sessionStorage.setItem(
      'autobridge.device-placement.job_1',
      JSON.stringify({ ...DRAFT, x: 'a' }),
    );
    expect(readDevicePlacement('job_1')).toBeNull();
    sessionStorage.setItem('autobridge.bms-placement.dev_1', '{깨진');
    expect(readBmsPlacement('dev_1')).toBeNull();
    expect(isPlacementDraft({ ...DRAFT, pointLabels: [1] })).toBe(false);
    expect(isPlacementDraft({ ...DRAFT, y: 120 })).toBe(false);
    expect(isPlacementDraft(null)).toBe(false);
    sessionStorage.clear();
  });
});
