import { ScrollRegion } from '@/shared/ui';
/* ③ 칸별 정확도 색 지도 (D1 heatmap) */

import styles from '../TestDashboard.module.css';
import { Panel, analysisState, useAnalysis } from './Panel';

export function AccuracyMap() {
  const state = useAnalysis();
  const a = state.status === 'ready' ? state.analysis : null;
  const rows = a?.heatmap.rows ?? [];
  const cols = a?.heatmap.cols ?? [];
  const wrong = a?.heatmap.wrong ?? new Set<string>();
  const fullRows = rows.filter((_, r) => cols.every((_, c) => !wrong.has(`${r}-${c}`))).length;
  return (
    <Panel
      no="③"
      title="칸별 정확도 색 지도"
      source="measured"
      sourceText={a ? `정답표 ${a.accuracy.rows}줄 · ${a.accuracy.cells}칸 채점` : '정답표 채점'}
      state={analysisState(state, (x) => x.heatmap.rows.length > 0 && x.heatmap.cols.length > 0)}
    >
      <ScrollRegion label="정답표 채점 표" className={styles.tableWrap}>
        <table className={styles.heat}>
          <thead>
            <tr>
              <th scope="col">줄</th>
              {cols.map((f) => (
                <th key={f} scope="col">
                  {f}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((name, r) => (
              <tr key={`${r}-${name}`}>
                <th scope="row">{name}</th>
                {cols.map((_, c) => {
                  const ok = !wrong.has(`${r}-${c}`);
                  return (
                    <td key={c} data-ok={ok} aria-label={ok ? '맞음' : '틀림'}>
                      {ok ? '' : '✕'}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
      <p className={styles.caption}>
        칸 정확도 {a?.accuracy.value == null ? '—' : `${(a.accuracy.value * 100).toFixed(1)}%`} · 줄
        전체가 맞은 비율 {rows.length ? `${((fullRows / rows.length) * 100).toFixed(0)}%` : '—'} · ✕
        = 정답표와 다른 칸
      </p>
    </Panel>
  );
}
