// 연동 완료 화면의 측정값: B3 승인 결과의 deviceId로 C2(GET /devices/{id}/points)를 받아 보여 준다.
// 값을 지어내지 않는다 — 아직 값이 없거나(404 · 응답 전) 통신이 끊기면 "수신 대기" · "통신 끊김"으로 둔다.

import { ApiError } from '@/shared/api/errors';
import type { ApiDeviceStatus } from '@/shared/lib/status';
import type { Schema } from '@/types/api';

export type PlacementMetric = { label: string; value: string; unit: string };

const one = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const two = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const time = new Intl.DateTimeFormat('ko-KR', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/** C2를 몇 ms마다 다시 받는지 */
export const PLACEMENT_POLL_MS = 2_000;

/**
 * 전압 · 전류 · 순시 전력 · 누적 전력량. 값이 없으면 "—".
 * 설비 상태(C1 status)가 offline이면 마지막 값이 남아 있어도 믿지 않는다.
 */
export function placementMetrics(
  reading: Schema<'Reading'> | undefined,
  deviceStatus: ApiDeviceStatus | null = null,
): PlacementMetric[] {
  const r = reading && deviceStatus !== 'offline' ? reading : null;
  const fmt = (v: number | undefined, f: Intl.NumberFormat) =>
    typeof v === 'number' && Number.isFinite(v) ? f.format(v) : '—';
  return [
    { label: '전압', value: fmt(r?.volt, one), unit: 'V' },
    { label: '전류', value: fmt(r?.curr, one), unit: 'A' },
    { label: '순시 전력', value: fmt(r?.powerKw, two), unit: 'kW' },
    { label: '누적 전력량', value: fmt(r?.energyKwh, one), unit: 'kWh' },
  ];
}

export type PlacementConnection = {
  /** 화면 색이 아니라 시험 · 접근성 설명용 */
  tone: 'live' | 'waiting' | 'offline';
  /** 연결 상태(수신 중 · 경보 · 수신 지연 · 통신 끊김 · 수신 대기). 바뀔 때만 화면 낭독기에 알린다 */
  state: string;
  /** 마지막 수신 시각 같은 덧붙임. 2초마다 바뀌므로 알리지 않는다 */
  detail: string;
  /** 화면에 보이는 한 줄: "상태 · 덧붙임" */
  text: string;
};

function connection(tone: PlacementConnection['tone'], state: string, detail: string) {
  return { tone, state, detail, text: `${state} · ${detail}` } satisfies PlacementConnection;
}

/** 설비 상태(C1) · 값 판정(C2)을 화면 낭독기에 알릴 한 단어로 */
function readingState(reading: Schema<'Reading'>, deviceStatus: ApiDeviceStatus | null): string {
  if (deviceStatus === 'alarm') return '경보';
  if (deviceStatus === 'delayed') return '수신 지연';
  if (reading.status === 'out_of_range') return '범위 밖 값';
  return '수신 중';
}

/**
 * 연결 상태 한 줄. 연결 상태는 C1 설비 상태(deviceStatus)에서, 값과 판정(ok · out_of_range)은 C2에서 읽는다.
 * 설비 목록을 아직 못 받았으면(null) C2 값만으로 "수신 중"이라고 본다.
 */
export function placementConnection(
  reading: Schema<'Reading'> | undefined,
  error: unknown,
  deviceStatus: ApiDeviceStatus | null = null,
): PlacementConnection {
  if (reading) {
    const at = Date.parse(reading.ts);
    const last = Number.isFinite(at)
      ? `마지막 수신 ${time.format(new Date(at))}`
      : '수신 시각 없음';
    if (deviceStatus === 'offline') return connection('offline', '통신 끊김', last);
    const state = readingState(reading, deviceStatus);
    return connection('live', state, `${last} · ${PLACEMENT_POLL_MS / 1000}초마다 확인`);
  }
  if (error instanceof ApiError && error.status === 404)
    return connection('waiting', '수신 대기', '게이트웨이가 첫 값을 보내면 표시합니다');
  if (error)
    return connection(
      'waiting',
      '수신 대기',
      `최신 값을 받지 못했습니다(${error instanceof Error ? error.message : '오류'})`,
    );
  return connection('waiting', '수신 대기', '첫 측정값을 기다리는 중입니다');
}
