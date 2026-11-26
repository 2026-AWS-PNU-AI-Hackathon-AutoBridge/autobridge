/* ④ Agent 수리 타임라인 (A7 → A6) */

import type { ReactNode } from 'react';
import { describeApiError } from '@/shared/api/errors';
import { stageLabel } from '../../agent/agent-types';
import { traceTimeline } from '../../agent/trace-timeline';
import { useLatestRepairTrace } from '../../api/queries';
import bms from '../bms.module.css';
import styles from '../TestDashboard.module.css';
import { Legend, Panel } from './Panel';

const AI_STAGES: ReadonlySet<string> = new Set([
  'parse_chunk',
  'map_to_standard',
  'repair_profile',
]);

export function AgentRepairTimeline() {
  // A7에서 수리가 있을 만한 최근 작업을 골라 A6 기록을 본다
  const latest = useLatestRepairTrace();
  const trace = latest.data ?? null;
  let body: ReactNode = <p className={bms.message}>단계 기록을 불러오는 중…</p>;
  if (latest.isError)
    body = <p className={bms.message}>불러오지 못했습니다: {describeApiError(latest.error)}</p>;
  if (latest.isSuccess && !trace) body = <p className={bms.message}>아직 실행 기록 없음</p>;
  if (trace) {
    const { bars, totalMs } = traceTimeline(trace);
    body = (
      <>
        <ol className={styles.timeline}>
          {bars.map(({ span: s, left, width }, i) => (
            <li key={i}>
              <span className={styles.tlLabel}>{stageLabel(s.name)}</span>
              <span className={styles.tlTrack}>
                <span
                  className={styles.tlBar}
                  data-lane={AI_STAGES.has(s.name) ? 'ai' : 'tool'}
                  data-status={s.status}
                  style={{ left: `${left}%`, width: `${width}%` }}
                  title={`${stageLabel(s.name)} · ${s.status === 'error' ? '실패' : '통과'}`}
                />
              </span>
              <span className={styles.tlMark} data-status={s.status}>
                {s.status === 'error' ? '✕ 실패' : s.status === 'running' ? '…' : '✓'}
              </span>
            </li>
          ))}
        </ol>
        <p className={styles.caption}>
          {trace.jobId} · {`수리 시도 ${trace.attempts}회`} · 총 {Math.round(totalMs / 1000)}초
        </p>
      </>
    );
  }
  return (
    <Panel
      no="④"
      title="Agent 수리 타임라인"
      source="run"
      sourceText={trace ? `Agent 단계 기록 (${trace.jobId})` : 'Agent 단계 기록'}
    >
      {body}
      <Legend
        items={[
          ['bar-ai', 'AI 단계'],
          ['bar-tool', '도구(코드) 단계'],
          ['bar-error', '실패'],
          ['bar-ok', '통과'],
        ]}
      />
    </Panel>
  );
}
