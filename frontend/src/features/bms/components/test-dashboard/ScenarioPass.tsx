import { ScrollRegion } from '@/shared/ui';
/* ⑥ 시나리오별 통과 · 처리 시간 (D1 scenarios) */

import styles from '../TestDashboard.module.css';
import { Panel, analysisState, useAnalysis } from './Panel';

const SCENARIO_RESULT: Record<string, string> = {
  pass: '통과',
  fail: '실패',
  site_check: '현장 확인',
};

export function ScenarioPass() {
  const state = useAnalysis();
  const rows = state.status === 'ready' ? state.analysis.scenarios : [];
  const maxSec = Math.max(1, ...rows.map((s) => s.elapsedS ?? 0));
  return (
    <Panel
      no="⑥"
      title="시나리오별 통과 · 처리 시간"
      source="measured"
      sourceText={`가상 미터 시나리오 ${rows.length}종 측정`}
      state={analysisState(state, (a) => a.scenarios.length > 0)}
    >
      <ScrollRegion label="시나리오 통과 표" className={styles.tableWrap}>
        <table className={styles.scen}>
          <thead>
            <tr>
              <th scope="col">시나리오</th>
              <th scope="col">결과</th>
              <th scope="col">처리 시간</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.name} data-all={s.result === 'pass'}>
                <th scope="row">{s.name}</th>
                <td>
                  <span className={styles.passBar}>
                    <span data-ok={s.result === 'pass'} />
                  </span>
                  {SCENARIO_RESULT[s.result] ?? s.result}
                </td>
                <td>
                  {s.elapsedS === null ? (
                    '—'
                  ) : (
                    <>
                      <span
                        className={styles.timeBar}
                        style={{ width: `${(s.elapsedS / maxSec) * 70}%` }}
                      />
                      {s.elapsedS.toFixed(1)}초
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
    </Panel>
  );
}
