// 화면에서만 쓰는 상태 타입(추이 · 연결 상태 · 경보). 서버 응답에서 온 화면 모델은 types.ts에 있다.

import type { AlarmAck, DeviceReading, DeviceStatus, DeviceWithReading } from './types';

/** 한 번의 C2 응답 묶음. fetchedAt은 화면이 응답을 받은 시각(ISO) */
export type ReadingSnapshot = {
  items: DeviceWithReading[];
  fetchedAt: string;
};

/** 화면을 연 뒤 메모리에 쌓는 추이 표본 */
export type HistoryPoint = { t: number; v: number | null };

/** 설비 한 대의 전체 측정값 표본. t는 측정 시각(없으면 수신 시각) */
export type ReadingSample = { t: number; reading: DeviceReading | null };

/** 응답 범위: 건물 전체 / 한 층 / 설비 한 대 */
export type RecordScope = 'building' | 'floor' | 'device';

export type ReadingHistory = {
  /** 설비 id → 전체 측정값(설비 상세 화면용, 최대 300개) */
  byDeviceReading: ReadonlyMap<string, readonly ReadingSample[]>;
  /** 설비 id → 대표값(전력미터 순시 전력 kW) */
  byDevice: ReadonlyMap<string, readonly HistoryPoint[]>;
  /** 층 id → 층 순시 전력 합계 kW */
  byFloorKw: ReadonlyMap<string, readonly HistoryPoint[]>;
  /** 건물 순시 전력 합계 kW */
  buildingKw: readonly HistoryPoint[];
};

/** checking = 아직 한 번도 받지 못함(첫 로딩) */
export type ConnectionState = 'checking' | 'ok' | 'stale' | 'error';

/** 자동 갱신과 연결 상태 */
export type LiveState = {
  autoRefresh: boolean;
  intervalMs: number;
  lastSuccessAt: string | null;
  lastError: string | null;
  /** 연속 실패 1~2회 · 측정값 실패 = stale, 3회 이상 = error, 첫 로딩 = checking */
  connection: ConnectionState;
};

/** 경보 패널 항목. C1 설비 상태에서 만든다(프론트에서 새로 판정하지 않는다). */
export type AlarmItem = {
  deviceId: string;
  deviceName: string;
  floorId: string;
  location: string;
  status: Exclude<DeviceStatus, 'normal'>;
  /** 화면에서 처음 본 시각(ISO). 서버의 발생 시각이 아니다. */
  firstSeenAt: string;
  /** 경보 확인함. 서버 E7(C1 alarmAck) */
  acknowledged: boolean;
  /** 마지막 경보 확인(누가 · 언제 · 메모). 확인한 적 없으면 null */
  ack: AlarmAck | null;
};
