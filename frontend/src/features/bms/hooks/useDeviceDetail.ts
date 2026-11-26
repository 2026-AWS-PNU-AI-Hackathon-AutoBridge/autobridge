import { useEffect, useMemo, useRef, useState } from 'react';
import { describeApiError } from '@/shared/api/errors';
import { useDeviceReadings, useRecentSamples } from '../api/queries';
import { withReadings } from '../model/devices';
import type { DeviceSummary } from '../types';
import type { useReadingHistory } from './useReadingHistory';

export type DeviceLiveState = {
  lastSuccessAt: string | null;
  error: string | null;
};

type History = ReturnType<typeof useReadingHistory>;

/**
 * 설비 상세: 열린 설비 한 대만 짧은 간격(2 · 5 · 10초)으로 받아 추이에 쌓는다(층 · 건물 합계에는 넣지 않는다).
 * 처음 열면 최근 30분 기록(C3)으로 그래프를 먼저 채운다. 못 받으면 연 뒤 받은 C2 값만 보인다.
 */
export function useDeviceDetail(devices: readonly DeviceSummary[], history: History) {
  const [detailId, setDetailId] = useState<string | null>(null);
  const [intervalMs, setIntervalMs] = useState(2_000);
  const [paused, setPaused] = useState(false);
  const device = detailId ? (devices.find((d) => d.id === detailId) ?? null) : null;
  const ids = useMemo(() => (device ? [device.id] : []), [device]);
  const readings = useDeviceReadings(ids, device && !paused ? intervalMs : false, !!device);

  const { record, seed } = history;
  const last = useRef(0);
  useEffect(() => {
    if (!device || !readings.complete || readings.updatedAt === last.current) return;
    last.current = readings.updatedAt;
    record(
      withReadings([device], readings.readings),
      new Date(readings.updatedAt).toISOString(),
      'device',
    );
  }, [device, readings.complete, readings.readings, readings.updatedAt, record]);

  // 최근 30분 기록(C3)은 설비를 열 때 한 번 받아 앞에 채운다
  const recent = useRecentSamples(device?.id ?? null);
  useEffect(() => {
    if (device && recent) seed(device.id, recent);
  }, [device, recent, seed]);

  const live: DeviceLiveState = {
    lastSuccessAt: readings.updatedAt ? new Date(readings.updatedAt).toISOString() : null,
    error:
      readings.lastError && readings.lastErrorAt > readings.updatedAt
        ? describeApiError(readings.lastError)
        : null,
  };
  return {
    detailId,
    device,
    samples: device ? (history.history.byDeviceReading.get(device.id) ?? []) : [],
    live,
    intervalMs,
    setIntervalMs,
    paused,
    togglePause: () => setPaused((p) => !p),
    /** 설비 상세를 연다(주기 조회를 다시 켠다) */
    open: (deviceId: string) => {
      setDetailId(deviceId);
      setPaused(false);
    },
    close: () => setDetailId(null),
  };
}
