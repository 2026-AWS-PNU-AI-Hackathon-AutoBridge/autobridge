// BMS 현황 본문: 설비 상세, 선택한 층(평면 · 합계 · 요약), 또는 건물 개요.

import { useBms } from '../BmsContext';
import { BuildingOverview } from '../components/BuildingOverview';
import styles from '../components/bms.module.css';
import { DeviceDetail } from '../components/DeviceDetail';
import { DeviceDigest } from '../components/DeviceDigest';
import { FloorPlan } from '../components/FloorPlan';
import { FloorTotals } from '../components/FloorTotals';
import { TrendPanel } from '../components/TrendPanel';
import { FLOOR_LAYOUTS } from '../floor-layouts';

export function MonitorView({ fill }: { fill: boolean }) {
  const { detail, floors, sim, nav } = useBms();
  const device = detail.device;
  if (!device) return <FloorPanel fill={fill} />;
  return (
    <DeviceDetail
      device={device}
      floor={floors.find((f) => f.id === device.floorId) ?? null}
      samples={detail.samples}
      live={detail.live}
      intervalMs={detail.intervalMs}
      paused={detail.paused}
      onIntervalChange={detail.setIntervalMs}
      onTogglePause={detail.togglePause}
      onBack={nav.closeDetail}
      onOverview={nav.showOverview}
      injectedLabel={sim.injections.get(device.id)?.summary}
    />
  );
}

/** 층을 고르기 전에는 건물 개요, 고른 뒤에는 그 층의 평면 · 합계 · 설비 요약 */
function FloorPanel({ fill }: { fill: boolean }) {
  const { floor, devices, devicesStatus, snapshot, floors, history, placement, nav } = useBms();
  const { floorState, selectedFloor } = floor;
  /** 이 층에 그릴 핀이 있는지: 설비가 있거나, 방금 연동해 "등록 중"으로 표시할 설비가 있거나 */
  const hasPins =
    floorState.status === 'ready' &&
    (floorState.items.length > 0 || placement?.floorId === floorState.floorId);
  return (
    <>
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>
          {selectedFloor ? `${selectedFloor.label} 설비` : '건물 개요'}
          <span className={styles.panelSub}>
            {selectedFloor ? selectedFloor.usage : '층을 선택하면 층 상세로 이동합니다'}
          </span>
        </h2>
        {selectedFloor && (
          <div className={styles.panelActions}>
            <button type="button" onClick={nav.showOverview} className={styles.buttonGhost}>
              ← 건물 개요
            </button>
            <button
              type="button"
              onClick={() => void floor.refetchFloor()}
              disabled={floorState.status === 'loading' || floor.floorFetching}
              className={styles.button}
            >
              최신값 새로고침
            </button>
          </div>
        )}
      </div>

      {floorState.status === 'ready' && selectedFloor && hasPins && (
        <div className={styles.floorBoard}>
          <div className={styles.floorDetail}>
            {/* 층 합계는 평면 오른쪽 위에 주석처럼 겹쳐 둔다 */}
            <div className={styles.planWithNote}>
              <FloorPlan
                floor={selectedFloor}
                layout={FLOOR_LAYOUTS[selectedFloor.id]}
                items={floorState.items}
                newPlacement={placement}
              />
              <FloorTotals items={floorState.items} compact />
            </div>
          </div>
          <DeviceDigest
            items={floorState.items}
            onPick={nav.scrollToCard}
            onMore={nav.scrollToFloorCards}
          />
        </div>
      )}

      {floorState.status === 'idle' && devicesStatus === 'ready' && (
        <BuildingOverview
          snapshot={snapshot}
          devices={devices}
          floors={floors}
          onSelectFloor={nav.openFloor}
        >
          <TrendPanel title="건물 순시 전력" points={history.buildingKw} unit="kW" fill={fill} />
        </BuildingOverview>
      )}
      {floorState.status === 'idle' && devicesStatus !== 'ready' && (
        <p className={styles.message}>
          왼쪽 건물에서 층을 누르면 해당 층의 설비 카드와 측정값이 표시됩니다.
        </p>
      )}
      {floorState.status === 'loading' && <p className={styles.message}>측정값을 불러오는 중…</p>}
      {floorState.status === 'error' && (
        <div role="alert" className={styles.alert}>
          <p className={styles.message}>측정값을 불러오지 못했습니다: {floorState.message}</p>
          <button type="button" onClick={() => void floor.refetchFloor()} className={styles.button}>
            다시 시도
          </button>
        </div>
      )}
      {floorState.status === 'ready' && !hasPins && (
        <p className={styles.message}>이 층에 등록된 설비가 없습니다.</p>
      )}
    </>
  );
}
