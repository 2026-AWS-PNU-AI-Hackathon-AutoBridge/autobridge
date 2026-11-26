import type { ReactNode } from 'react';
import type { ReadingSnapshot } from '../dashboard-types';
import { buildingEnergyKwh, buildingPowerKw, floorPowerKw } from '../selectors';
import type { DeviceSummary, FloorConfig } from '../types';
import bms from './bms.module.css';
import styles from './BuildingOverview.module.css';
import { Value, timeFormat } from './MetricValue';
import { STATUS_LABEL, countByStatus, worstStatus } from './status';
import { StatusGlyph } from './StatusGlyph';

type Props = {
  snapshot: ReadingSnapshot | null;
  devices: readonly DeviceSummary[];
  floors: readonly FloorConfig[];
  onSelectFloor: (floorId: string) => void;
  /** 건물 전력 추이 등 아래에 붙일 내용 */
  children?: ReactNode;
};

function basis(used: number, total: number, unitName: string): string {
  if (total === 0) return `${unitName} 없음`;
  return used === total
    ? `${unitName} ${total}대 기준`
    : `${unitName} ${total}대 중 ${used}대 기준`;
}

/** 층을 고르기 전 오른쪽 패널: 건물 전체 KPI와 층별 전력 */
export function BuildingOverview({ snapshot, devices, floors, onSelectFloor, children }: Props) {
  if (!snapshot) {
    return <p className={bms.message}>건물 전체 측정값을 불러오는 중…</p>;
  }

  const items = snapshot.items;
  const power = buildingPowerKw(items);
  const energy = buildingEnergyKwh(items);
  const counts = countByStatus(devices.map((d) => d.status));
  const alarmCount = counts.warning + counts.fault + counts.offline;

  const floorRows = floors.map((floor) => ({
    floor,
    power: floorPowerKw(items, floor.id),
    status: worstStatus(devices.filter((d) => d.floorId === floor.id).map((d) => d.status)),
  }));
  const maxKw = Math.max(1, ...floorRows.map((r) => r.power.value ?? 0));

  return (
    <div className={styles.overview}>
      <div className={styles.head}>
        <h3 className={styles.title}>건물 전체</h3>
        <span className={styles.at}>
          수신{' '}
          <time dateTime={snapshot.fetchedAt}>
            {timeFormat.format(new Date(snapshot.fetchedAt))}
          </time>
        </span>
      </div>

      <dl className={styles.kpis}>
        <div className={styles.kpi}>
          <dt>총 순시 전력</dt>
          <dd className={styles.kpiValue}>
            <Value value={power.value} unit="kW" />
          </dd>
          <dd className={styles.kpiBasis}>{basis(power.used, power.total, '전력미터')}</dd>
        </div>
        <div className={styles.kpi}>
          <dt>누적 전력량</dt>
          <dd className={styles.kpiValue}>
            <Value value={energy.value} unit="kWh" />
          </dd>
          <dd className={styles.kpiBasis}>{basis(energy.used, energy.total, '전력미터')}</dd>
        </div>
        <div className={styles.kpi} data-alert={alarmCount > 0}>
          <dt>이상·경보 설비</dt>
          <dd className={styles.kpiValue}>
            {alarmCount}
            <span className={bms.unit}>/ {devices.length}대</span>
          </dd>
          <dd className={styles.kpiBasis}>
            값 이상 {counts.fault} · 경보 {counts.warning} · 통신 끊김 {counts.offline}
          </dd>
        </div>
      </dl>

      <section className={styles.floorsBlock} aria-labelledby="bms-floor-power-title">
        <h3 id="bms-floor-power-title" className={styles.subTitle}>
          층별 순시 전력
        </h3>
        <ul className={styles.bars}>
          {floorRows.map(({ floor, power: p, status }) => (
            <li key={floor.id}>
              <button
                type="button"
                className={styles.barRow}
                onClick={() => onSelectFloor(floor.id)}
              >
                <span className={styles.barFloor}>{floor.label}</span>
                <span className={`${styles.barStatus} ${bms.tone}`} data-status={status ?? 'none'}>
                  <StatusGlyph status={status} />
                  {status ? STATUS_LABEL[status] : '설비 없음'}
                </span>
                <span className={styles.track} aria-hidden>
                  <span
                    className={styles.fill}
                    style={{ width: `${((p.value ?? 0) / maxKw) * 100}%` }}
                  />
                </span>
                <span className={styles.barValue}>
                  <Value value={p.value} unit="kW" />
                </span>
                <span className={styles.barBasis}>
                  {p.used === p.total ? `미터 ${p.total}대` : `미터 ${p.total}대 중 ${p.used}대`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      {children}

      <p className={bms.message}>층을 누르면 그 층의 입체 평면, 층 합계, 설비 카드가 표시됩니다.</p>
    </div>
  );
}
