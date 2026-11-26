// 가상 미터 시연 기록: 빠른 시나리오, 적용 중인 설정, 고장 주입 시험 작업, 시연 기록.

import {
  FAULT_LABEL,
  type FaultJob,
  type Injection,
  type SimState,
} from '../../simulation/sim-types';
import type { DeviceSummary } from '../../types';
import { timeFormat } from '../MetricValue';
import styles from '../SimulationPanel.module.css';
import { usable, type Scenario } from './scenarios';

const JOB_LABEL: Record<FaultJob['status'], string> = {
  RUNNING: '시험 중',
  DETECTED: '오류 검출',
  MISSED: '미검출',
  UNKNOWN: '확인 불가',
};

export function ScenarioList({
  scenarios,
  devices,
  injections,
  floorLabel,
  onRun,
}: {
  scenarios: readonly Scenario[];
  devices: readonly DeviceSummary[];
  injections: SimState['injections'];
  floorLabel: (floorId: string) => string;
  onRun: (s: Scenario) => void;
}) {
  return (
    <div className={styles.block}>
      <h3 className={styles.blockTitle}>빠른 시나리오</h3>
      <ul className={styles.scenarios}>
        {scenarios.map((s) => {
          const device = devices.find((d) => d.id === s.deviceId);
          return (
            <li key={s.id}>
              <button
                type="button"
                className={styles.scenario}
                disabled={!device || !usable(device)}
                onClick={() => onRun(s)}
              >
                <span className={styles.scenarioTitle}>{s.title}</span>
                <span className={styles.scenarioTarget}>
                  {device
                    ? `${floorLabel(device.floorId)} · ${device.name}`
                    : s.deviceId || '대상 미터 없음 (온라인 전력미터가 없습니다)'}
                  {device && injections.has(device.id) && ' (설정 중)'}
                </span>
                <span className={styles.scenarioDesc}>{s.desc}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function ActiveInjections({
  active,
  devices,
  floorLabel,
  onClear,
  onClearAll,
  onOpenDetail,
}: {
  active: readonly Injection[];
  devices: readonly DeviceSummary[];
  floorLabel: (floorId: string) => string;
  onClear: (inj: Injection) => void;
  onClearAll: () => void;
  onOpenDetail: (deviceId: string) => void;
}) {
  return (
    <div className={styles.block}>
      <div className={styles.blockHead}>
        <h3 className={styles.blockTitle}>적용 중인 설정</h3>
        {active.length > 0 && (
          <button type="button" className={styles.textButton} onClick={onClearAll}>
            모두 해제
          </button>
        )}
      </div>
      {active.length === 0 ? (
        <p className={styles.empty}>적용 중인 설정이 없습니다.</p>
      ) : (
        <ul className={styles.list}>
          {active.map((inj) => {
            const device = devices.find((d) => d.id === inj.deviceId);
            return (
              <li key={inj.deviceId} className={styles.item}>
                <div className={styles.itemMain}>
                  <span className={styles.itemName}>
                    {device ? `${floorLabel(device.floorId)} · ` : ''}
                    {inj.deviceName}
                  </span>
                  <span className={styles.itemSummary}>{inj.summary}</span>
                  <span className={styles.itemMeta}>
                    적용 {timeFormat.format(new Date(inj.startAt))}
                  </span>
                </div>
                <div className={styles.itemActions}>
                  <button
                    type="button"
                    className={styles.small}
                    onClick={() => onOpenDetail(inj.deviceId)}
                  >
                    상세
                  </button>
                  <button type="button" className={styles.small} onClick={() => onClear(inj)}>
                    복구
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function FaultJobList({ jobs }: { jobs: readonly FaultJob[] }) {
  return (
    <div className={styles.block}>
      <h3 className={styles.blockTitle}>고장 주입 시험 작업</h3>
      {jobs.length === 0 ? (
        <p className={styles.empty}>시작한 시험이 없습니다.</p>
      ) : (
        <ul className={styles.list}>
          {jobs.map((j) => (
            <li key={j.jobId} className={styles.job} data-status={j.status}>
              <div className={styles.itemMain}>
                <span className={styles.itemName}>
                  {j.jobId} · {j.deviceName}
                </span>
                <span className={styles.itemSummary}>
                  {FAULT_LABEL[j.type].name} <code className={styles.code}>{j.type}</code>
                </span>
                {j.resultText && <span className={styles.itemMeta}>{j.resultText}</span>}
                <span className={styles.itemMeta}>
                  시작 {timeFormat.format(new Date(j.startedAt))}
                  {j.finishedAt && ` · 완료 ${timeFormat.format(new Date(j.finishedAt))}`}
                </span>
              </div>
              <span className={styles.jobBadge} data-status={j.status}>
                {JOB_LABEL[j.status]}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function SimulationLog({ log }: { log: SimState['log'] }) {
  return (
    <details className={styles.log}>
      <summary>시연 기록 ({log.length})</summary>
      {log.length === 0 ? (
        <p className={styles.empty}>기록이 없습니다.</p>
      ) : (
        <ol className={styles.logList}>
          {log.map((e) => (
            <li key={e.id} data-type={e.type}>
              <time dateTime={new Date(e.at).toISOString()}>
                {timeFormat.format(new Date(e.at))}
              </time>
              <span>{e.text}</span>
            </li>
          ))}
        </ol>
      )}
      <p className={styles.logNote}>
        조작 기록은 이 브라우저에만 남습니다. 적용 중인 설정은 서버 가상 미터에서 다시 읽습니다.
      </p>
    </details>
  );
}
