import { ScrollRegion } from '@/shared/ui';
import { useState } from 'react';
import type { HistoryPoint, ReadingSample } from '../dashboard-types';
import type { DeviceLiveState } from '../hooks/useDeviceDetail';
import type { DeviceReading, DeviceSummary, FloorConfig } from '../types';
import bms from './bms.module.css';
import styles from './DeviceDetail.module.css';
import { KIND_LABEL, KindIcon, Value, numberFormat, timeFormat } from './MetricValue';
import { STATUS_LABEL } from './status';
import { StatusGlyph } from './StatusGlyph';
import { TimeSeriesChart } from './TimeSeriesChart';

/** 그래프 안내: 실제 모드는 처음 열 때 최근 30분 기록(C3)을 채운 뒤 C2 값을 이어 그린다 */
export const HISTORY_NOTE =
  '처음 열 때 최근 30분 기록(10초 평균)을 받아 채우고, 그 뒤 수신한 값을 이어 그립니다.';

type MetricDef = {
  key: string;
  label: string;
  unit: string;
  pick: (r: DeviceReading | null) => number | null;
};

const METER_METRICS: [MetricDef, ...MetricDef[]] = [
  {
    key: 'power',
    label: '순시 전력',
    unit: 'kW',
    pick: (r) => (r?.kind === 'power-meter' ? r.powerKw : null),
  },
  {
    key: 'voltage',
    label: '전압',
    unit: 'V',
    pick: (r) => (r?.kind === 'power-meter' ? r.voltageV : null),
  },
  {
    key: 'current',
    label: '전류',
    unit: 'A',
    pick: (r) => (r?.kind === 'power-meter' ? r.currentA : null),
  },
  {
    key: 'energy',
    label: '누적 전력량',
    unit: 'kWh',
    pick: (r) => (r?.kind === 'power-meter' ? r.energyKwh : null),
  },
];

const WINDOWS = [
  { id: '1m', label: '1분', ms: 60_000 },
  { id: '5m', label: '5분', ms: 300_000 },
  { id: 'all', label: '전체', ms: null },
] as const;
type WindowId = (typeof WINDOWS)[number]['id'];

const LIVE_INTERVALS = [2_000, 5_000, 10_000] as const;

type Props = {
  device: DeviceSummary;
  floor: FloorConfig | null;
  samples: readonly ReadingSample[];
  live: DeviceLiveState;
  intervalMs: number;
  paused: boolean;
  onIntervalChange: (ms: number) => void;
  onTogglePause: () => void;
  onBack: () => void;
  onOverview: () => void;
  /** 시연 주입 중이면 그 요약 */
  injectedLabel?: string;
};

function stats(points: readonly HistoryPoint[]) {
  const vs = points.map((p) => p.v).filter((v): v is number => v !== null);
  if (vs.length === 0) return null;
  const sum = vs.reduce((a, b) => a + b, 0);
  return {
    current: vs[vs.length - 1]!,
    previous: vs.length > 1 ? vs[vs.length - 2]! : null,
    min: Math.min(...vs),
    max: Math.max(...vs),
    avg: sum / vs.length,
    count: vs.length,
  };
}

/** 설비 상세: 전체 측정 항목, 실시간 추이 그래프, 최근 측정 기록 */
export function DeviceDetail(props: Props) {
  const { device, floor, samples, live, intervalMs, paused } = props;
  const [windowId, setWindowId] = useState<WindowId>('5m');

  const metrics = METER_METRICS;
  const latest = samples.length ? samples[samples.length - 1] : null;
  const latestReading = latest?.reading ?? null;
  const lastT = latest?.t ?? 0;
  const win = WINDOWS.find((w) => w.id === windowId)!;
  const inWindow = win.ms === null ? samples : samples.filter((s) => s.t >= lastT - win.ms);
  const domain: [number, number] | undefined =
    win.ms === null || !latest ? undefined : [lastT - win.ms, lastT];

  const measuredAt = latestReading?.measuredAt
    ? timeFormat.format(new Date(latestReading.measuredAt))
    : null;
  const offline = device.status === 'offline';
  const [primary, ...secondary] = metrics;

  const series = (m: MetricDef): HistoryPoint[] =>
    inWindow.map((s) => ({ t: s.t, v: m.pick(s.reading) }));

  return (
    <div className={styles.detail}>
      <nav className={styles.crumbs} aria-label="위치">
        <button type="button" className={styles.crumb} onClick={props.onOverview}>
          건물 개요
        </button>
        <span aria-hidden>›</span>
        <button type="button" className={styles.crumb} onClick={props.onBack}>
          {floor?.label ?? device.floorId} 설비
        </button>
        <span aria-hidden>›</span>
        <span className={styles.crumbNow} aria-current="page">
          {device.name}
        </span>
      </nav>

      <div className={styles.head}>
        <div className={styles.titleBlock}>
          <h2 className={styles.title} tabIndex={-1}>
            <KindIcon kind={device.kind} />
            {device.name}
          </h2>
          <div className={styles.meta}>
            <span className={styles.mono}>{device.id}</span>
            <span>
              {floor?.label ?? device.floorId} · {device.location}
            </span>
            <span>{KIND_LABEL[device.kind]}</span>
          </div>
          {props.injectedLabel && (
            <span className={bms.injectTag}>시연 주입 중 · {props.injectedLabel}</span>
          )}
        </div>
        <span className={`${bms.chip} ${bms.tone}`} data-status={device.status}>
          <StatusGlyph status={device.status} />
          {STATUS_LABEL[device.status]}
        </span>
      </div>

      <div className={styles.liveBar}>
        <span className={styles.live} data-on={!paused}>
          <span className={styles.liveDot} aria-hidden />
          {paused ? '실시간 수신 일시정지' : `실시간 수신 · ${intervalMs / 1000}초마다`}
        </span>
        <span className={styles.liveMeta}>
          마지막 수신 {live.lastSuccessAt ? timeFormat.format(new Date(live.lastSuccessAt)) : '—'}
          {live.error && <span className={styles.liveError}> · 수신 실패: {live.error}</span>}
        </span>
        <div className={styles.liveControls}>
          <div className={styles.segment} role="group" aria-label="수신 간격">
            {LIVE_INTERVALS.map((ms) => (
              <button
                key={ms}
                type="button"
                aria-pressed={intervalMs === ms}
                className={styles.segBtn}
                onClick={() => props.onIntervalChange(ms)}
              >
                {ms / 1000}초
              </button>
            ))}
          </div>
          <button type="button" className={bms.button} onClick={props.onTogglePause}>
            {paused ? '다시 수신' : '일시정지'}
          </button>
        </div>
      </div>

      <p className={styles.note}>{HISTORY_NOTE}</p>

      {offline && (
        <div className={bms.alert} role="status">
          <p className={bms.message}>
            통신 끊김 상태입니다. 마지막 수신 {measuredAt ?? '기록 없음'}. 새 값이 들어오지 않아
            그래프가 비어 있을 수 있습니다.
          </p>
        </div>
      )}

      <div className={styles.windowBar}>
        <span className={styles.windowLabel}>표시 구간</span>
        <div className={styles.segment} role="group" aria-label="표시 구간">
          {WINDOWS.map((w) => (
            <button
              key={w.id}
              type="button"
              aria-pressed={windowId === w.id}
              className={styles.segBtn}
              onClick={() => setWindowId(w.id)}
            >
              {w.label}
            </button>
          ))}
        </div>
        <span className={styles.windowMeta}>표본 {inWindow.length}개</span>
      </div>

      <MetricPanel metric={primary} points={series(primary)} domain={domain} big />

      <div className={styles.grid}>
        {secondary.map((m) => (
          <MetricPanel key={m.key} metric={m} points={series(m)} domain={domain} />
        ))}
      </div>

      <SampleTable samples={samples} metrics={metrics} />

      <dl className={styles.info}>
        <div>
          <dt>설비 ID</dt>
          <dd className={styles.mono}>{device.id}</dd>
        </div>
        <div>
          <dt>종류</dt>
          <dd>{KIND_LABEL[device.kind]}</dd>
        </div>
        <div>
          <dt>위치</dt>
          <dd>
            {floor?.label ?? device.floorId} · {device.location}
          </dd>
        </div>
        <div>
          <dt>마지막 측정 시각</dt>
          <dd>{measuredAt ?? '—'}</dd>
        </div>
        <div>
          <dt>데이터 출처</dt>
          <dd>서버 최신 측정값</dd>
        </div>
        <div>
          <dt>정상 범위 기준</dt>
          <dd>미정 · BE와 확정 필요 (화면에서 임계값을 판정하지 않음)</dd>
        </div>
      </dl>
    </div>
  );
}

function MetricPanel({
  metric,
  points,
  domain,
  big = false,
}: {
  metric: MetricDef;
  points: HistoryPoint[];
  domain?: [number, number];
  big?: boolean;
}) {
  const s = stats(points);
  const delta = s && s.previous !== null ? s.current - s.previous : null;
  return (
    <section className={styles.metric} data-big={big} aria-label={`${metric.label} 추이`}>
      <div className={styles.metricHead}>
        <div>
          <h3 className={styles.metricLabel}>{metric.label}</h3>
          <div className={styles.metricValue}>
            <Value value={s?.current ?? null} unit={metric.unit} />
          </div>
          {delta !== null && (
            <div className={styles.delta} data-dir={delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'}>
              {delta > 0 ? '▲' : delta < 0 ? '▼' : '–'} {numberFormat.format(Math.abs(delta))}{' '}
              {metric.unit}
              <span className={styles.deltaNote}> 직전 대비</span>
            </div>
          )}
        </div>
        <dl className={styles.stats}>
          <div>
            <dt>최저</dt>
            <dd>{s ? numberFormat.format(s.min) : '—'}</dd>
          </div>
          <div>
            <dt>평균</dt>
            <dd>{s ? numberFormat.format(s.avg) : '—'}</dd>
          </div>
          <div>
            <dt>최고</dt>
            <dd>{s ? numberFormat.format(s.max) : '—'}</dd>
          </div>
        </dl>
      </div>
      <TimeSeriesChart
        points={points}
        label={metric.label}
        unit={metric.unit}
        height={big ? 240 : 140}
        domain={domain}
        compact={!big}
      />
    </section>
  );
}

function SampleTable({
  samples,
  metrics,
}: {
  samples: readonly ReadingSample[];
  metrics: MetricDef[];
}) {
  const rows = samples.slice(-12).reverse();
  return (
    <details className={styles.table}>
      <summary>최근 측정 기록 표로 보기 ({Math.min(samples.length, 12)}개)</summary>
      {rows.length === 0 ? (
        <p className={bms.message}>아직 수신한 값이 없습니다.</p>
      ) : (
        <ScrollRegion label="최근 측정 기록 표" className={styles.tableScroll}>
          <table>
            <thead>
              <tr>
                <th scope="col">측정 시각</th>
                {metrics.map((m) => (
                  <th key={m.key} scope="col">
                    {m.label} ({m.unit})
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.t}>
                  <td>{timeFormat.format(new Date(s.t))}</td>
                  {metrics.map((m) => {
                    const v = m.pick(s.reading);
                    return <td key={m.key}>{v === null ? '—' : numberFormat.format(v)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
    </details>
  );
}
