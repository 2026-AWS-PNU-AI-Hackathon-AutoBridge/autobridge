/* ⑤ 켬/끔 · 기준선 비교 (D1 onoff) */

import styles from '../TestDashboard.module.css';
import { Panel, analysisState, useAnalysis } from './Panel';

/** 켬/끔 줄의 값 표시: 0~1 사이 소수는 비율(%), 그 밖은 건수 */
function onoffText(v: number | null): string {
  if (v === null) return '측정 실패';
  if (!Number.isInteger(v) && v >= 0 && v <= 1) return `${(v * 100).toFixed(1)}%`;
  return `${v}`;
}

export function Ablation() {
  const state = useAnalysis();
  const rows = state.status === 'ready' ? state.analysis.onoff : [];
  const ratio = (v: number) => !Number.isInteger(v) && v >= 0 && v <= 1;
  const maxCount = Math.max(
    1,
    ...rows.flatMap((r) => (r.value !== null && !ratio(r.value) ? [r.value] : [])),
  );
  return (
    <Panel
      no="⑤"
      title="켬/끔 · 기준선 비교"
      source="measured"
      sourceText={`아이디어별 켬/끔 측정 ${rows.length}줄`}
      state={analysisState(state, (a) => a.onoff.length > 0)}
    >
      <ul className={styles.ablation}>
        {rows.map((r) => {
          const width =
            r.value === null ? 0 : ratio(r.value) ? r.value * 100 : (r.value / maxCount) * 100;
          const off = / 끔| 기준선|챗봇/.test(r.name);
          return (
            <li key={r.name}>
              <span className={styles.abRow}>
                <span className={styles.abLabel}>{off ? '끔' : '켬'}</span>
                <span className={styles.abTrack}>
                  <span
                    className={styles.abBar}
                    data-kind={off ? 'off' : 'on'}
                    style={{ width: `${Math.min(100, Math.max(0, width))}%` }}
                  />
                </span>
                <span className={styles.abVal}>{onoffText(r.value)}</span>
              </span>
              <span className={styles.abMetric}>{r.name}</span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
