import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { describeApiError } from '@/shared/api/errors';
import { useMe } from '@/shared/api/queries';
import { useBmsDevices, useDeviceReadings, useRefetchBms } from '../api/queries';
import { auditStore } from '../audit/audit-store';
import { withDeviceInfo } from '../audit/server-audit';
import { STATUS_LABEL } from '../components/status';
import type { AlarmItem, LiveState, ReadingSnapshot } from '../dashboard-types';
import { ackAlarm } from '../data/alarm-ack';
import { withReadings } from '../model/devices';
import { deriveAlarms } from '../selectors';
import type { DeviceSummary } from '../types';
import { useConnection } from './useConnection';
import { useControlRequests } from './useControlRequests';
import { useDiagnosisPolling } from './useDiagnosisPolling';
import { useFaultJobPolling } from './useFaultJobPolling';
import type { useReadingHistory } from './useReadingHistory';
import { useSimulation } from './useSimulation';
import { useStoredBoolean } from './useStoredBoolean';

/** 건물 전체(C1 · C2) 조회 주기. 시연 주입 중에는 상태 변화가 빨리 보이도록 3초 */
const INTERVAL_MS = 10_000;
const SIM_INTERVAL_MS = 3_000;
const EMPTY: DeviceSummary[] = [];

type Record = ReturnType<typeof useReadingHistory>['record'];

/** 설비 목록이 바뀔 때마다 경보 목록을 고친다. 처음 받은 목록은 서버의 확인 기록(alarmAck)을 그대로 믿는다 */
function useAlarms(devices: readonly DeviceSummary[] | undefined) {
  const [alarms, setAlarms] = useState<AlarmItem[]>([]);
  const [seen, setSeen] = useState<readonly DeviceSummary[] | undefined>(undefined);
  if (devices && devices !== seen) {
    setSeen(devices);
    setAlarms((prev) => deriveAlarms(devices, prev, new Date().toISOString(), seen === undefined));
  }

  /** 경보 확인: E7로 서버에 남기고(C1 alarmAck), 받은 기록을 바로 표시한다. 실패하면 던진다 */
  const acknowledge = useCallback(
    async (deviceId: string) => {
      const alarm = alarms.find((a) => a.deviceId === deviceId);
      const ack = await ackAlarm(deviceId);
      if (alarm)
        auditStore.record({
          category: '경보',
          action: '경보 확인',
          target: `${alarm.deviceId} · ${alarm.deviceName}`,
          detail: `상태 ${STATUS_LABEL[alarm.status]} · 확인 ${ack.by}`,
        });
      setAlarms((prev) =>
        prev
          .map((a) => (a.deviceId === deviceId ? { ...a, acknowledged: true, ack } : a))
          .sort((a, b) => Number(a.acknowledged) - Number(b.acknowledged)),
      );
    },
    [alarms],
  );
  return { alarms, acknowledge };
}

/**
 * 건물 전체 데이터: 설비 목록(C1) · 건물 최신 값(C2) · 경보 · 제어 제안 · 연결 상태.
 * 진단 작업 · 고장 주입 시험 진행 확인(A5)도 여기서 한 번만 돌린다.
 */
export function useBuildingData(record: Record) {
  // 화면 감사 기록의 행위자는 로그인한 사용자다
  const me = useMe();
  const actor = me.data ? `${me.data.name} (${me.data.email})` : null;
  useEffect(() => auditStore.setActor(actor), [actor]);

  const [autoRefresh, setAutoRefresh] = useStoredBoolean('bms.autoRefresh', true);
  const sim = useSimulation();
  const refreshMs = sim.injections.size > 0 ? SIM_INTERVAL_MS : INTERVAL_MS;
  const devicesQuery = useBmsDevices(autoRefresh ? refreshMs : false);
  const devices = devicesQuery.data ?? EMPTY;
  const building = useDeviceReadings(
    devices.map((d) => d.id),
    autoRefresh ? refreshMs : false,
    !!devicesQuery.data,
  );
  const hasDevices = !!devicesQuery.data;
  const snapshot = useMemo<ReadingSnapshot | null>(
    () =>
      hasDevices && building.complete
        ? {
            items: withReadings(devices, building.readings),
            // 설비가 없으면 C2를 부르지 않으니 목록(C1)을 받은 시각을 쓴다
            fetchedAt: new Date(building.updatedAt || devicesQuery.dataUpdatedAt).toISOString(),
          }
        : null,
    [
      hasDevices,
      building.complete,
      building.readings,
      building.updatedAt,
      devicesQuery.dataUpdatedAt,
      devices,
    ],
  );

  // 건물 추이: 한 번의 갱신 주기에 한 점만 쌓는다(층 1초 조회가 같은 설비 값을 더 자주 바꿔도)
  const lastBuilding = useRef(0);
  useEffect(() => {
    if (!snapshot || building.fetching) return;
    const at = Date.parse(snapshot.fetchedAt);
    if (at - lastBuilding.current < refreshMs * 0.8) return;
    lastBuilding.current = at;
    record(snapshot.items, snapshot.fetchedAt, 'building');
  }, [snapshot, building.fetching, refreshMs, record]);

  const { alarms, acknowledge } = useAlarms(devicesQuery.data);
  const control = useControlRequests();
  // 진단 작업 확인(A5) · 고장 주입 시험 확인(A5)은 탭과 관계없이 대시보드 전체에서 돌린다
  useDiagnosisPolling(() => void control.refresh());
  useFaultJobPolling();
  // 제어 제안(E3)에는 설비 이름 · 층이 없을 수 있어 설비 목록(C1)으로 채운다(대기열 · 감사 기록 공통)
  const requests = useMemo(
    () => withDeviceInfo(control.list.requests, devices),
    [control.list.requests, devices],
  );

  const health = useConnection(devicesQuery, [building]);
  const live: LiveState = {
    autoRefresh,
    intervalMs: refreshMs,
    lastSuccessAt: health.lastSuccessAt,
    lastError: health.lastError,
    connection: health.connection,
  };
  const refetchAll = useRefetchBms();

  return {
    devices,
    // 목록을 한 번이라도 받았으면 다음 갱신이 실패해도 받은 목록을 그대로 보인다(연결 상태 줄이 실패를 알린다)
    devicesStatus: hasDevices
      ? ('ready' as const)
      : devicesQuery.isError
        ? ('error' as const)
        : ('loading' as const),
    devicesError: devicesQuery.error ? describeApiError(devicesQuery.error) : null,
    devicesUpdatedAt: devicesQuery.dataUpdatedAt,
    retryDevices: () => void devicesQuery.refetch(),
    snapshot,
    alarms,
    acknowledge,
    control,
    requests,
    sim,
    live,
    failures: health.failures,
    refreshing: devicesQuery.isFetching,
    refreshNow: () => void refetchAll(),
    toggleAuto: () => {
      const next = !autoRefresh;
      setAutoRefresh(next);
      if (next) void refetchAll();
    },
  };
}
