import type { ConnectionState, LiveState } from '../dashboard-types';
import type { DeviceStatus } from '../types';
import { timeFormat } from './MetricValue';
import { STATUS_LABEL, STATUS_ORDER } from './status';
import { StatusGlyph } from './StatusGlyph';
import styles from './StatusBar.module.css';

type Props = {
  live: LiveState;
  counts: Record<DeviceStatus, number> | null;
  refreshing: boolean;
  onToggleAuto?: () => void;
  onRefreshNow?: () => void;
};

function connectionLabel(state: ConnectionState): string {
  if (state === 'error') return '연결 실패';
  if (state === 'stale') return '응답 지연';
  if (state === 'checking') return '연결 확인 중';
  return '연결 정상';
}

/** 화면 맨 위 관제 상태 줄: 데이터 출처, 연결, 마지막 갱신, 상태별 설비 수, 자동 갱신 */
export function StatusBar({ live, counts, refreshing, onToggleAuto, onRefreshNow }: Props) {
  const last = live.lastSuccessAt ? timeFormat.format(new Date(live.lastSuccessAt)) : '—';
  const seconds = Math.round(live.intervalMs / 1000);

  return (
    <section className={styles.bar} aria-label="관제 상태">
      <div className={styles.group}>
        <span className={styles.source} data-source="api">
          API 연결
        </span>
        <span className={styles.conn} data-conn={live.connection}>
          <span className={styles.connDot} aria-hidden />
          {connectionLabel(live.connection)}
        </span>
        <span className={styles.time}>
          마지막 갱신 <time dateTime={live.lastSuccessAt ?? undefined}>{last}</time>
        </span>
        {refreshing && (
          <span className={styles.refreshing}>
            <span className={styles.spinner} aria-hidden />
            갱신 중…
          </span>
        )}
        {live.lastError && live.connection !== 'ok' && (
          <span className={styles.error} role="status">
            갱신 실패: {live.lastError}
          </span>
        )}
      </div>

      {counts && (
        <ul className={styles.counts} aria-label="건물 전체 상태별 설비 수">
          {STATUS_ORDER.map((s) => (
            <li key={s}>
              <StatusGlyph status={s} />
              <span className={styles.countLabel}>{STATUS_LABEL[s]}</span>
              <strong>{counts[s]}</strong>
            </li>
          ))}
        </ul>
      )}

      {(onToggleAuto || onRefreshNow) && (
        <div className={styles.actions}>
          {onToggleAuto && (
            <button
              type="button"
              role="switch"
              aria-checked={live.autoRefresh}
              onClick={onToggleAuto}
              className={styles.switch}
            >
              <span className={styles.track} aria-hidden>
                <span className={styles.thumb} />
              </span>
              자동 갱신 <span className={styles.interval}>{seconds}초</span>
            </button>
          )}
          {onRefreshNow && (
            <button
              type="button"
              onClick={onRefreshNow}
              disabled={refreshing}
              className={styles.now}
            >
              지금 갱신
            </button>
          )}
        </div>
      )}
    </section>
  );
}
