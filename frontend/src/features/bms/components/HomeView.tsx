import { useState, type ReactNode } from 'react';
import { useBms } from '../BmsContext';
import { DeviceExplorer } from './WorkspacePanels';
import { buildingEnergyKwh, buildingPowerKw } from '../selectors';
import bms from './bms.module.css';
import { BuildingView } from './BuildingView';
import styles from './HomeView.module.css';
import { Value } from './MetricValue';
import { countByStatus } from './status';
import { SummaryPanel } from './SummaryPanel';
import sum from './SummaryPanel.module.css';

/**
 * 홈: 주요 지표 → 설비 검색 → 운영 요약 → 펼쳐 보는 3D 건물 순서로 둔다.
 * 3D 건물은 펼쳤을 때만 그려 첫 화면을 가볍게 한다.
 */
export function HomeView({ extra }: { extra?: ReactNode }) {
  const { floors, devices, snapshot, alarms, requests, sim, floor, detail, nav } = useBms();
  const onGo = nav.changeView;
  const counts = countByStatus(devices.map((d) => d.status));
  const items = snapshot?.items ?? [];
  const power = snapshot ? buildingPowerKw(items) : null;
  const energy = snapshot ? buildingEnergyKwh(items) : null;
  const unack = alarms.filter((a) => !a.acknowledged);
  const pending = requests.filter((r) => r.status === 'pending');
  const abnormal = counts.warning + counts.fault + counts.offline;

  const building = (
    <section className={styles.stage} aria-label="3D 건물">
      <BuildingView
        floors={floors}
        devices={devices}
        snapshot={snapshot}
        selectedFloorId={floor.selectedFloorId}
        selectedDeviceId={detail.detailId}
        onSelectFloor={nav.openFloor}
        onSelectDevice={nav.pickDevice}
        hero
      />
      <p className={styles.hint}>
        층을 누르면 현황 화면에서 그 층의 설비와 실시간 값을 봅니다. 설비 아이콘을 누르면 설비
        상세로 갑니다.
      </p>
    </section>
  );
  const metrics = (
    <section className={styles.kpis} aria-label="주요 현황 요약">
      <button
        type="button"
        className={`${sum.kpi} ${styles.kpiWide}`}
        onClick={() => onGo('monitor')}
      >
        <span className={sum.kpiLabel}>건물 순시 전력</span>
        <span className={sum.kpiValue}>
          <Value value={power?.value ?? null} unit="kW" />
        </span>
        <span className={sum.kpiSub}>
          {power ? `전력미터 ${power.used}/${power.total}대 값 기준` : '값을 불러오는 중'}
        </span>
      </button>
      <button type="button" className={sum.kpi} onClick={() => onGo('monitor')}>
        {/* C2 energyKwh는 미터의 누적값이다(이번 달 값이 아님) */}
        <span className={sum.kpiLabel}>누적 전력량</span>
        <span className={sum.kpiValue}>
          <Value value={energy?.value ?? null} unit="kWh" />
        </span>
        <span className={sum.kpiSub}>{energy ? `${energy.used}/${energy.total}대 합계` : '—'}</span>
      </button>
      <button
        type="button"
        className={sum.kpi}
        data-alert={abnormal > 0}
        onClick={() => onGo('monitor')}
      >
        <span className={sum.kpiLabel}>설비 상태</span>
        <span className={sum.kpiValue}>
          {counts.normal}
          <span className={bms.unit}>/ {devices.length}대 정상</span>
        </span>
        <span className={sum.kpiSub}>
          값 이상 {counts.fault} · 경보 {counts.warning} · 통신 끊김 {counts.offline}
        </span>
      </button>
      <button
        type="button"
        className={sum.kpi}
        data-alert={unack.length > 0}
        onClick={() => onGo('monitor')}
      >
        <span className={sum.kpiLabel}>확인 안 한 경보</span>
        <span className={sum.kpiValue}>
          {unack.length}
          <span className={bms.unit}>건</span>
        </span>
        <span className={sum.kpiSub}>전체 경보 {alarms.length}건</span>
      </button>
      <button
        type="button"
        className={sum.kpi}
        onClick={() => (pending[0] ? nav.showInQueue(pending[0].id) : onGo('diagnosis'))}
      >
        <span className={sum.kpiLabel}>승인 대기 제어</span>
        <span className={sum.kpiValue}>
          {pending.length}
          <span className={bms.unit}>건</span>
        </span>
      </button>
    </section>
  );

  return (
    <div className={styles.home}>
      <div className={styles.head}>
        <h2 className={styles.title} tabIndex={-1}>
          건물 전체 현황
        </h2>
        <span className={styles.sub}>
          {floors.length}개 층 · 설비 {devices.length}대
        </span>
        {sim.injections.size > 0 && (
          <span className={bms.injectTag}>시연 주입 {sim.injections.size}건 진행 중</span>
        )}
      </div>

      {metrics}
      <DeviceExplorer devices={devices} onSelect={nav.pickDevice} />
      <div className={styles.workspaceColumns}>
        <SummaryPanel />
        {extra}
      </div>
      <BuildingDisclosure label="건물 위치로 설비 찾기">{building}</BuildingDisclosure>
    </div>
  );
}

function BuildingDisclosure({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className={styles.buildingDetails}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{label}</summary>
      {open && children}
    </details>
  );
}
