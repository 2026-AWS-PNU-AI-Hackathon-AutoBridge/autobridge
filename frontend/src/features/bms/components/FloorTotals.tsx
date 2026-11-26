import type { DeviceWithReading, MeterReading } from '../types';
import styles from './bms.module.css';
import { voltageRange } from '../selectors';
import { Value, numberFormat } from './MetricValue';
import { STATUS_LABEL, STATUS_ORDER, countByStatus } from './status';
import { StatusGlyph } from './StatusGlyph';

// 층 전체 합계. 값이 없는(null) 설비는 합계에서 빼고, 몇 대 기준인지 함께 적는다.

function meterReadings(items: readonly DeviceWithReading[]) {
  return items
    .filter((d) => d.kind === 'power-meter')
    .map((d) => (d.reading?.kind === 'power-meter' ? d.reading : null));
}

/** 값이 있지만 "값 이상" 상태인 전력미터 수. 합계에는 들어가므로 따로 알린다. */
function faultMetersWith(
  items: readonly DeviceWithReading[],
  pick: (r: MeterReading) => number | null,
): number {
  return items.filter(
    (d) =>
      d.kind === 'power-meter' &&
      d.status === 'fault' &&
      d.reading?.kind === 'power-meter' &&
      pick(d.reading) !== null,
  ).length;
}

function aggregate(
  readings: readonly (MeterReading | null)[],
  pick: (r: MeterReading) => number | null,
) {
  const values = readings.map((r) => (r ? pick(r) : null)).filter((v): v is number => v !== null);
  const sum = values.reduce((a, b) => a + b, 0);
  return { count: values.length, sum: values.length ? sum : null };
}

function VoltageRangeValue({ min, max }: { min: number | null; max: number | null }) {
  if (min === null || max === null) return <Value value={null} unit="" />;
  if (min === max) return <Value value={min} unit="V" />;
  return (
    <>
      {numberFormat.format(min)}
      <span className={styles.rangeSep} aria-hidden>
        ~
      </span>
      <span className={styles.srOnly}>부터 </span>
      {numberFormat.format(max)}
      <span className={styles.unit}>V</span>
    </>
  );
}

function basis(used: number, total: number, unitName: string, faultIncluded: number): string {
  if (total === 0) return `${unitName} 없음`;
  const base =
    used === total ? `${unitName} ${total}대 기준` : `${unitName} ${total}대 중 ${used}대 기준`;
  return faultIncluded > 0 ? `${base}, 값 이상 ${faultIncluded}대 포함` : base;
}

function round(v: number | null, digits: number): number | null {
  if (v === null) return null;
  const p = 10 ** digits;
  return Math.round(v * p) / p;
}

export function FloorTotals({
  items,
  compact = false,
}: {
  items: readonly DeviceWithReading[];
  /** true면 평면 오른쪽 위에 겹치는 작은 주석 상자로 그린다 */
  compact?: boolean;
}) {
  const meters = meterReadings(items);
  const power = aggregate(meters, (r) => r.powerKw);
  const energy = aggregate(meters, (r) => r.energyKwh);
  // 3상(380V)·단상(220V) 미터가 섞여 있어 평균 대신 최저~최고로 표시한다.
  const volts = voltageRange(items);

  const counts = countByStatus(items.map((d) => d.status));

  return (
    <section
      className={styles.totals}
      data-compact={compact || undefined}
      aria-labelledby="bms-totals-title"
    >
      <div className={styles.totalsHead}>
        <h3 id="bms-totals-title" className={styles.totalsTitle}>
          층 합계
        </h3>
      </div>
      <dl className={styles.totalsGrid}>
        <div className={styles.total}>
          <dt>총 순시 전력</dt>
          <dd className={styles.totalValue}>
            <Value value={round(power.sum, 2)} unit="kW" />
          </dd>
          <dd className={styles.totalBasis}>
            {basis(
              power.count,
              meters.length,
              '전력미터',
              faultMetersWith(items, (r) => r.powerKw),
            )}
          </dd>
        </div>
        <div className={styles.total}>
          <dt>누적 전력량</dt>
          <dd className={styles.totalValue}>
            <Value value={round(energy.sum, 1)} unit="kWh" />
          </dd>
          <dd className={styles.totalBasis}>
            {basis(
              energy.count,
              meters.length,
              '전력미터',
              faultMetersWith(items, (r) => r.energyKwh),
            )}
          </dd>
        </div>
        <div className={styles.total}>
          <dt>전압 범위</dt>
          <dd className={styles.totalValue}>
            <VoltageRangeValue min={volts.min} max={volts.max} />
          </dd>
          <dd className={styles.totalBasis}>
            {basis(
              volts.used,
              meters.length,
              '전력미터',
              faultMetersWith(items, (r) => r.voltageV),
            )}
          </dd>
        </div>
      </dl>
      <ul className={styles.summary} aria-label="상태별 설비 수">
        {STATUS_ORDER.map((s) => (
          <li key={s}>
            <StatusGlyph status={s} />
            {STATUS_LABEL[s]} <strong>{counts[s]}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
