import { ScrollRegion } from '@/shared/ui';
/* ② 고장 × 검사 탐지표 (D1 detection) */

import { FAULT_TYPE, type FaultType } from '../../api/bms';
import { FAULT_LABEL } from '../../simulation/sim-types';
import styles from '../TestDashboard.module.css';
import { Panel, analysisState, useAnalysis } from './Panel';

/** 계약 FaultRequest.type(word_swap …) → 화면 고장 이름 */
const FAULT_BY_CONTRACT = Object.fromEntries(
  (Object.entries(FAULT_TYPE) as [FaultType, string][]).map(([ui, name]) => [name, ui]),
) as Record<string, FaultType | undefined>;
const DETECT_CHECKS = [
  ['range', '범위 검사'],
  ['truth', '참값 대조'],
  ['physics', '전력 검산(경고만)'],
] as const;

export function FaultMatrix() {
  const state = useAnalysis();
  const rows = state.status === 'ready' ? state.analysis.detection.matrix : [];
  const det = state.status === 'ready' ? state.analysis.detection : null;
  return (
    <Panel
      no="②"
      title="고장 × 검사 탐지표"
      source="measured"
      sourceText={det ? `고장 주입 측정 ${det.caught}/${det.total}종 탐지` : '고장 주입 측정'}
      state={analysisState(state, (a) => a.detection.matrix.length > 0)}
    >
      <ScrollRegion label="고장 탐지 표" className={styles.tableWrap}>
        <table className={styles.matrix}>
          <thead>
            <tr>
              <th scope="col">고장</th>
              {DETECT_CHECKS.map(([, label]) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
              <th scope="col">결과</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const ui = FAULT_BY_CONTRACT[r.fault];
              const caught = r.range || r.truth || r.physics;
              return (
                <tr key={r.fault}>
                  <th scope="row">
                    {ui ? FAULT_LABEL[ui].name : r.fault} <code>{ui ?? r.fault}</code>
                  </th>
                  {DETECT_CHECKS.map(([key]) => (
                    <td key={key} data-v={r[key] ? '탐지' : '놓침'}>
                      {r[key] ? '● 탐지' : '○ 놓침'}
                    </td>
                  ))}
                  <td data-v={caught ? '탐지' : '놓침'} className={styles.result}>
                    {caught ? '● 탐지' : '○ 놓침'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollRegion>
      <p className={styles.caption}>
        검사 하나가 놓쳐도 다른 검사가 잡습니다. 결과 열이 전부 &ldquo;탐지&rdquo;여야 합니다.
      </p>
    </Panel>
  );
}
