import { useEffect, useMemo, useRef, useState } from 'react';
import { describeApiError } from '@/shared/api/errors';
import { useDeviceReadings } from '../api/queries';
import { withReadings } from '../model/devices';
import type { DeviceSummary, DeviceWithReading, FloorConfig } from '../types';
import type { useReadingHistory } from './useReadingHistory';

/** 선택한 층의 C2 최신 값은 1초마다 받는다 */
const FLOOR_LIVE_MS = 1_000;

type FloorState =
  | { status: 'idle' }
  | { status: 'loading'; floorId: string }
  | { status: 'error'; floorId: string; message: string }
  | { status: 'ready'; floorId: string; items: DeviceWithReading[]; fetchedAt: string };

type Record = ReturnType<typeof useReadingHistory>['record'];

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 그 설비 카드로 스크롤해 포커스를 주고 잠깐 강조한다. 카드가 없으면 false */
export function flashCard(deviceId: string): boolean {
  const el = document.getElementById(`device-${deviceId}`);
  if (!el) return false;
  el.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  el.focus({ preventScroll: true });
  el.dataset.flash = 'true';
  setTimeout(() => delete el.dataset.flash, 2000);
  return true;
}

/**
 * 선택한 층과 그 층 설비의 최신 값(C2, 1초 주기). 설비 상세가 열려 있거나 자동 갱신을 끄면 주기 조회를 멈춘다.
 * 받은 값은 층 · 설비 추이에 쌓는다.
 */
export function useFloorView({
  floors,
  devices,
  devicesUpdatedAt,
  live,
  record,
}: {
  floors: readonly FloorConfig[];
  devices: readonly DeviceSummary[];
  /** 설비 목록(C1)을 받은 시각(epoch ms) */
  devicesUpdatedAt: number;
  /** 주기 조회를 할지(자동 갱신 켜짐 · 설비 상세 닫힘) */
  live: boolean;
  record: Record;
}) {
  const [selectedFloorId, setSelectedFloorId] = useState<string | null>(null);
  const floorDevices = useMemo(
    () => (selectedFloorId ? devices.filter((d) => d.floorId === selectedFloorId) : []),
    [devices, selectedFloorId],
  );
  const readings = useDeviceReadings(
    floorDevices.map((d) => d.id),
    live ? FLOOR_LIVE_MS : false,
    selectedFloorId !== null,
  );

  const floorState = useMemo<FloorState>(() => {
    if (!selectedFloorId) return { status: 'idle' };
    if (readings.complete)
      return {
        status: 'ready',
        floorId: selectedFloorId,
        // 값이 없는 설비는 reading을 비워 둔다 — 카드 · 평면이 "수신 대기"로 보인다
        items: withReadings(floorDevices, readings.readings),
        // 설비가 없는 층은 C2를 부르지 않으니 목록(C1)을 받은 시각을 쓴다
        fetchedAt: new Date(readings.updatedAt || devicesUpdatedAt).toISOString(),
      };
    if (readings.firstError)
      return {
        status: 'error',
        floorId: selectedFloorId,
        message: describeApiError(readings.firstError),
      };
    return { status: 'loading', floorId: selectedFloorId };
  }, [
    selectedFloorId,
    floorDevices,
    readings.complete,
    readings.readings,
    readings.updatedAt,
    readings.firstError,
    devicesUpdatedAt,
  ]);

  // 층 추이: 새 값을 받을 때마다 한 점(다 받은 뒤에만)
  const lastFloor = useRef(0);
  useEffect(() => {
    if (floorState.status !== 'ready' || readings.fetching) return;
    const at = Date.parse(floorState.fetchedAt);
    if (at === lastFloor.current) return;
    lastFloor.current = at;
    record(floorState.items, floorState.fetchedAt, 'floor');
  }, [floorState, readings.fetching, record]);

  // 경보 [보기]: 층 측정값이 준비되면 그 설비 카드로 스크롤하고 포커스 · 강조한다
  const pendingFocus = useRef<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    const deviceId = pendingFocus.current;
    if (!deviceId || floorState.status !== 'ready') return;
    if (!floorState.items.some((d) => d.id === deviceId)) return;
    pendingFocus.current = null;
    flashCard(deviceId);
  }, [floorState, focusTick]);

  return {
    floorState,
    selectedFloorId,
    selectedFloor: floors.find((f) => f.id === selectedFloorId) ?? null,
    selectFloor: setSelectedFloorId,
    /** 층을 열고, 값이 준비되면 그 설비 카드로 간다 */
    focusOnReady: (deviceId: string) => {
      pendingFocus.current = deviceId;
      setFocusTick((t) => t + 1);
    },
    refetchFloor: readings.refetch,
    floorFetching: readings.fetching,
  };
}
