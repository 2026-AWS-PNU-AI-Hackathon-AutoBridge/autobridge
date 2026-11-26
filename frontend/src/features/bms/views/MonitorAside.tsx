// BMS 현황 왼쪽: 층 선택(건물 그림 + 층 목록).

import { useBms } from '../BmsContext';
import { BuildingFloors } from '../components/BuildingFloors';
import { BuildingView } from '../components/BuildingView';
import styles from '../components/bms.module.css';
import { floorPowerKw } from '../selectors';

/** 설비 목록을 못 받았을 때 알림과 다시 시도 */
export function DevicesError() {
  const { devicesError, retryDevices } = useBms();
  return (
    <div role="alert" className={styles.alert}>
      <p className={styles.message}>설비 목록을 불러오지 못했습니다: {devicesError}</p>
      <button type="button" onClick={retryDevices} className={styles.button}>
        다시 시도
      </button>
    </div>
  );
}

export function MonitorAside({ fill }: { fill: boolean }) {
  const { floors, devices, devicesStatus, snapshot, floor, detail, nav } = useBms();
  const floorKw = snapshot
    ? Object.fromEntries(floors.map((f) => [f.id, floorPowerKw(snapshot.items, f.id).value]))
    : undefined;
  return (
    <aside className={styles.aside} aria-labelledby="bms-floor-title">
      <h2 id="bms-floor-title" className={styles.sideTitle}>
        층 선택
      </h2>
      {devicesStatus === 'loading' && <p className={styles.message}>설비 목록을 불러오는 중…</p>}
      {devicesStatus === 'error' && <DevicesError />}
      {devicesStatus === 'ready' && (
        <>
          <BuildingView
            floors={floors}
            devices={devices}
            snapshot={snapshot}
            selectedFloorId={floor.selectedFloorId}
            selectedDeviceId={detail.detailId}
            onSelectFloor={nav.openFloor}
            onSelectDevice={nav.pickDevice}
            fill={fill}
          />
          <BuildingFloors
            floors={floors}
            devices={devices}
            selectedFloorId={floor.selectedFloorId}
            onSelect={nav.openFloor}
            floorPowerKw={floorKw}
          />
        </>
      )}
    </aside>
  );
}
