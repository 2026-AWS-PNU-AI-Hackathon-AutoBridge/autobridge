import type { DeviceStatus, DeviceSummary, FloorConfig } from '../types';
import styles from './bms.module.css';
import { STATUS_LABEL, STATUS_ORDER, worstStatus } from './status';
import { StatusGlyph } from './StatusGlyph';
import { formatPlain } from './MetricValue';

type Props = {
  floors: readonly FloorConfig[];
  devices: readonly DeviceSummary[];
  selectedFloorId: string | null;
  onSelect: (floorId: string) => void;
  /** 층 id → 층 순시 전력 합계 kW. 없으면 표시하지 않는다. */
  floorPowerKw?: Readonly<Record<string, number | null>>;
};

// 2D 층 단면 보기. 왼쪽 세로선은 전력 간선이고, 층마다 분기점에 가장 심각한 상태를 표시한다.
// 3D 건물은 의존성 추가 합의 후 별도 컴포넌트로 추가한다.
export function BuildingFloors({
  floors,
  devices,
  selectedFloorId,
  onSelect,
  floorPowerKw,
}: Props) {
  return (
    <>
      <div className={styles.building} role="group" aria-label="건물 층 선택">
        <div className={styles.roof} aria-hidden />
        <ul className={styles.floors}>
          {floors.map((floor) => {
            const floorDevices = devices.filter((d) => d.floorId === floor.id);
            const status = worstStatus(floorDevices.map((d) => d.status));
            const selected = floor.id === selectedFloorId;
            return (
              <li key={floor.id} className={styles.floorRow}>
                <span
                  className={`${styles.tap} ${styles.tone}`}
                  data-status={status ?? 'none'}
                  aria-hidden
                >
                  <StatusGlyph status={status} />
                </span>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onSelect(floor.id)}
                  className={styles.floor}
                >
                  <span className={styles.floorName}>{floor.label}</span>
                  <span className={styles.floorUsage}>{floor.usage}</span>
                  <FloorStatus
                    status={status}
                    count={floorDevices.length}
                    powerKw={floorPowerKw ? (floorPowerKw[floor.id] ?? null) : undefined}
                  />
                </button>
              </li>
            );
          })}
        </ul>
        <div className={styles.ground} aria-hidden />
      </div>

      <ul className={styles.legend} aria-label="상태 표시 기준">
        {STATUS_ORDER.map((s) => (
          <li key={s}>
            <StatusGlyph status={s} />
            {STATUS_LABEL[s]}
          </li>
        ))}
      </ul>
    </>
  );
}

function FloorStatus({
  status,
  count,
  powerKw,
}: {
  status: DeviceStatus | null;
  count: number;
  powerKw?: number | null;
}) {
  if (status === null) {
    return (
      <span className={styles.floorMeta}>
        <span className={styles.floorCount}>설비 없음</span>
      </span>
    );
  }
  return (
    <span className={styles.floorMeta}>
      <span className={styles.floorCount}>
        설비 {count}
        {powerKw !== undefined && (
          <span className={styles.floorKw}> · {formatPlain(powerKw, 'kW')}</span>
        )}
      </span>
      <span className={`${styles.floorStatus} ${styles.tone}`} data-status={status}>
        <span className={styles.srOnly}>층 상태 </span>
        {STATUS_LABEL[status]}
      </span>
    </span>
  );
}
