import { useCallback, useState } from 'react';
import type { HistoryPoint, ReadingHistory, ReadingSample, RecordScope } from '../dashboard-types';
import { buildingPowerKw, floorPowerKw, primaryValue } from '../selectors';
import type { DeviceWithReading } from '../types';

// 이 화면을 연 뒤 받은 값을 메모리에 쌓는다. 과거 값을 지어내 미리 채우지 않는다.
// 설비 상세는 처음에 서버의 최근 30분 기록(C3 30m)으로 채우고(seed, hooks/useDeviceDetail) 그 뒤 C2 값을 이어 붙인다.
// 새로고침하면 사라진다.

const EMPTY: ReadingHistory = {
  byDeviceReading: new Map(),
  byDevice: new Map(),
  byFloorKw: new Map(),
  buildingKw: [],
};

/** 설비 상세용 전체 측정값 보관 개수 (2초 간격이면 약 10분) */
const DEVICE_SAMPLE_MAX = 300;

function append<T extends { t: number }>(
  list: readonly T[] | undefined,
  point: T,
  max: number,
): readonly T[] {
  const prev = list ?? [];
  const last = prev[prev.length - 1];
  if (last && point.t <= last.t) return prev; // 같은 측정값이거나 늦게 도착한 응답은 버린다
  const next = [...prev, point];
  return next.length > max ? next.slice(next.length - max) : next;
}

export function useReadingHistory(max = 60) {
  const [history, setHistory] = useState<ReadingHistory>(EMPTY);

  /**
   * 응답 하나를 기록한다.
   * scope = building: 건물 합계·층 합계·설비 모두 / floor: 층 합계·설비 / device: 설비만
   * (설비 한 대만 받은 응답으로 층 합계를 만들면 틀린 값이 되므로 device는 층·건물에 넣지 않는다)
   */
  const record = useCallback(
    (items: readonly DeviceWithReading[], fetchedAt: string, scope: RecordScope) => {
      const fetchT = Date.parse(fetchedAt);
      setHistory((prev) => {
        const byDevice = new Map(prev.byDevice);
        const byDeviceReading = new Map(prev.byDeviceReading);
        for (const d of items) {
          byDevice.set(d.id, append(byDevice.get(d.id), { t: fetchT, v: primaryValue(d) }, max));
          // 상세 화면은 측정 시각 기준으로 쌓는다. 같은 측정값을 여러 번 받아도 한 번만 남는다.
          const measuredT = d.reading?.measuredAt ? Date.parse(d.reading.measuredAt) : fetchT;
          const sample: ReadingSample = {
            t: Number.isFinite(measuredT) ? measuredT : fetchT,
            reading: d.reading,
          };
          byDeviceReading.set(d.id, append(byDeviceReading.get(d.id), sample, DEVICE_SAMPLE_MAX));
        }

        let byFloorKw = prev.byFloorKw;
        if (scope !== 'device') {
          const next = new Map(prev.byFloorKw);
          for (const floorId of new Set(items.map((d) => d.floorId))) {
            next.set(
              floorId,
              append(
                next.get(floorId),
                { t: fetchT, v: floorPowerKw(items, floorId).value } as HistoryPoint,
                max,
              ),
            );
          }
          byFloorKw = next;
        }

        const buildingKw =
          scope === 'building'
            ? append(prev.buildingKw, { t: fetchT, v: buildingPowerKw(items).value }, max)
            : prev.buildingKw;
        return { byDeviceReading, byDevice, byFloorKw, buildingKw };
      });
    },
    [max],
  );

  /** 설비 한 대의 지난 기록(C3)을 앞에 채운다. 이미 받은 C2 값보다 앞선 것만 넣는다 */
  const seed = useCallback((deviceId: string, samples: readonly ReadingSample[]) => {
    if (samples.length === 0) return;
    setHistory((prev) => {
      const now = prev.byDeviceReading.get(deviceId) ?? [];
      const first = now[0]?.t ?? Infinity;
      const merged = [...samples.filter((s) => s.t < first), ...now].slice(-DEVICE_SAMPLE_MAX);
      const byDeviceReading = new Map(prev.byDeviceReading);
      byDeviceReading.set(deviceId, merged);
      return { ...prev, byDeviceReading };
    });
  }, []);

  return { history, record, seed };
}
