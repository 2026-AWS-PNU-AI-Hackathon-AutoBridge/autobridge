// 시험 측정 대시보드: 9개 그래프를 배치만 한다. 패널마다 이 폴더의 파일 하나다.

import { useTestAnalysis } from '../../api/queries';
import type { ControlRequest } from '../../control/control-types';
import type { DeviceSummary } from '../../types';
import styles from '../TestDashboard.module.css';
import { Ablation } from './Ablation';
import { AccuracyMap } from './AccuracyMap';
import { AgentRepairTimeline } from './AgentRepairTimeline';
import { ControlAuditTimeline } from './ControlAuditTimeline';
import { FaultMatrix } from './FaultMatrix';
import { LiveField } from './LiveField';
import { Analysis, toAnalysisState } from './Panel';
import { PfReport } from './PfReport';
import { ScenarioPass } from './ScenarioPass';
import { TruthVsRead } from './TruthVsRead';

/** 그래프 ①⑧이 볼 미터: 통신 끊김이 아닌 첫 전력미터 */
function firstMeter(devices: readonly DeviceSummary[]): DeviceSummary | null {
  return devices.find((d) => d.kind === 'power-meter' && d.status !== 'offline') ?? null;
}

/** 시험 측정 대시보드 9개 그래프. 모두 서버 값이고, 값이 없으면 "측정 전"으로 숨긴다 */
export function TestDashboard({
  devices,
  requests = [],
}: {
  devices: readonly DeviceSummary[];
  /** 제어 제안(E3) — ⑨ 제어 감사 타임라인에 서버 감사 기록을 합친다 */
  requests?: readonly ControlRequest[];
}) {
  // D1 분석 칸은 ①②③⑤⑥가 함께 쓴다. 한 번만 불러 패널마다 나눠 준다
  const analysis = toAnalysisState(useTestAnalysis());
  const meter = firstMeter(devices);
  return (
    <Analysis.Provider value={analysis}>
      <section className={styles.dashboard} aria-labelledby="bms-test-dashboard">
        <div className={styles.head}>
          <h3 id="bms-test-dashboard" className={styles.headTitle}>
            측정 추이 · 분석
          </h3>
        </div>
        <p className={styles.note}>
          수신값 · 작업 기록 · 서버 시험 측정을 표시합니다. 아직 측정하지 않은 그래프는 숨깁니다.
        </p>
        <div className={styles.grid}>
          <TruthVsRead meter={meter} />
          <FaultMatrix />
          <AccuracyMap />
          <AgentRepairTimeline />
          <Ablation />
          <ScenarioPass />
          <LiveField devices={devices} />
          <PfReport meter={meter} />
          <ControlAuditTimeline requests={requests} />
        </div>
      </section>
    </Analysis.Provider>
  );
}
