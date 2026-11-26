import type { DeviceWithReading, MeterReading } from '../types';
import styles from './bms.module.css';
import { KIND_LABEL, KindIcon, Value, timeFormat } from './MetricValue';
import { STATUS_LABEL } from './status';
import { StatusGlyph } from './StatusGlyph';
import { Sparkline } from './Sparkline';
import type { HistoryPoint } from '../dashboard-types';
import { FRESHNESS_LABEL, formatAge, freshnessOf } from '../freshness';

// 카드 머리에는 <header>를 쓰지 않는다. globals.css의 사이트 헤더용 header 규칙이 그대로 적용되기 때문이다.
type Props = {
  device: DeviceWithReading;
  /** 이 화면을 연 뒤 쌓은 대표값 추이(순시 전력 kW) */
  history?: readonly HistoryPoint[];
  /** 설비 상세·실시간 추이 화면 열기 */
  onOpenDetail?: () => void;
  /** 가상 미터 설정(C4) 중이면 그 요약. 시연으로 바꾼 값임을 카드에 표시한다. */
  injectedLabel?: string;
  /** 현재 시각(epoch ms). 주면 수신 신선도(실시간 · 5초 지연 · 15초 끊김)를 표시한다. */
  now?: number;
  /** false면 카드에 #device-<id> 앵커를 달지 않는다(요약 줄이 앵커일 때). 기본 true */
  anchor?: boolean;
};

export function DeviceCard({
  device,
  history,
  onOpenDetail,
  injectedLabel,
  now,
  anchor = true,
}: Props) {
  const r = device.reading;
  const measuredAt = r?.measuredAt ? timeFormat.format(new Date(r.measuredAt)) : null;
  const fresh =
    now === undefined || device.status === 'offline' ? null : freshnessOf(r?.measuredAt, now);

  return (
    <article
      id={anchor ? `device-${device.id}` : undefined}
      tabIndex={anchor ? -1 : undefined}
      className={`${styles.card} ${styles.tone}`}
      data-status={device.status}
    >
      <div className={styles.cardHead}>
        <div>
          <h3 className={styles.cardName}>
            <KindIcon kind={device.kind} />
            {device.name}
          </h3>
          <div className={styles.cardMeta}>
            <span className={styles.deviceId}>{device.id}</span>
            <span>{device.location}</span>
            <span>{KIND_LABEL[device.kind]}</span>
          </div>
          {injectedLabel && <span className={styles.injectTag}>시연 주입 · {injectedLabel}</span>}
        </div>
        <span className={styles.chip}>
          <StatusGlyph status={device.status} />
          {STATUS_LABEL[device.status]}
        </span>
      </div>

      <MeterMetrics r={r} />

      {history && (
        <div className={styles.cardTrend}>
          <span className={styles.cardTrendLabel}>전력 추이</span>
          <Sparkline points={history} label={`${device.name} 순시 전력`} unit="kW" height={34} />
        </div>
      )}

      <p className={styles.cardFoot} data-status={device.status}>
        {device.status === 'offline'
          ? `통신 끊김 · 마지막 수신 ${measuredAt ?? '기록 없음'}`
          : measuredAt
            ? `측정 시각 ${measuredAt}`
            : '수신 대기 · 아직 받은 값이 없습니다'}
        {fresh && fresh.state !== 'unknown' && (
          <span className={styles.fresh} data-fresh={fresh.state}>
            {FRESHNESS_LABEL[fresh.state]}
            {fresh.state !== 'live' && fresh.ageMs !== null && ` · ${formatAge(fresh.ageMs)}`}
          </span>
        )}
      </p>

      {onOpenDetail && (
        <div className={styles.cardActions}>
          <button
            type="button"
            className={styles.buttonAccent}
            onClick={onOpenDetail}
            aria-label={`${device.name} 상세·실시간 추이 보기`}
          >
            상세·추이
          </button>
        </div>
      )}
    </article>
  );
}

function MeterMetrics({ r }: { r: MeterReading | null }) {
  return (
    <div className={styles.metrics}>
      <dl className={styles.hero}>
        <dt>순시 전력</dt>
        <dd>
          <Value value={r?.powerKw} unit="kW" />
        </dd>
      </dl>
      <dl className={styles.secondaryList}>
        <div className={styles.secondary}>
          <dt>전압</dt>
          <dd>
            <Value value={r?.voltageV} unit="V" />
          </dd>
        </div>
        <div className={styles.secondary}>
          <dt>전류</dt>
          <dd>
            <Value value={r?.currentA} unit="A" />
          </dd>
        </div>
        <div className={styles.secondary}>
          <dt>누적 전력량</dt>
          <dd>
            <Value value={r?.energyKwh} unit="kWh" />
          </dd>
        </div>
      </dl>
    </div>
  );
}
