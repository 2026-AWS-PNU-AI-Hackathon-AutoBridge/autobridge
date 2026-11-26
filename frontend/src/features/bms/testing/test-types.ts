// 시험 측정 타입. 선택한 설비를 일정 간격으로 반복 조회해 응답률·지연·결측·안정성을 잰다.

import type { DeviceKind, DeviceReading, DeviceStatus } from '../types';

export type TestConfig = {
  deviceIds: string[];
  intervalMs: number;
  durationMs: number;
};

export type TestSample = {
  /** 응답 시각(epoch ms) */
  t: number;
  ok: boolean;
  /** 이 브라우저에서 잰 왕복 시간. 실패면 null */
  latencyMs: number | null;
  reading: DeviceReading | null;
  /** 같은 시점 설비 목록(C1) 상태 */
  status: DeviceStatus | null;
  error?: string;
};

export type TestRun = {
  id: string;
  config: TestConfig;
  devices: Record<string, { name: string; kind: DeviceKind; floorId: string }>;
  startedAt: number;
  endedAt: number | null;
  state: 'running' | 'done' | 'stopped';
  attempts: number;
  samples: Record<string, TestSample[]>;
};

export type TestCheck = { label: string; pass: boolean; detail: string };

export type DeviceTestResult = {
  deviceId: string;
  name: string;
  kind: DeviceKind;
  attempts: number;
  okCount: number;
  responseRate: number;
  latencyAvg: number | null;
  latencyP95: number | null;
  missing: number;
  abnormal: number;
  /** 안정성 지표 대상(전압 또는 풍량)의 변동계수(%) */
  cvPct: number | null;
  cvLabel: string;
  checks: TestCheck[];
  pass: boolean;
};
