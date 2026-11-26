// 가상 미터 시연: C4 전압 · 알람 · 통신 고장 설정과 C5 고장 주입 시험. 조각은 simulation/ 폴더에 있다.

import { useState } from 'react';
import { scenarioTargets } from '../simulation/scenario-targets';
import type { SimState } from '../simulation/sim-types';
import type { DeviceReading, DeviceSummary, FloorConfig } from '../types';
import bms from './bms.module.css';
import { SCENARIOS, usable } from './simulation/scenarios';
import { CommSwitch, FaultTestForm, TwinForm } from './simulation/SimulationForms';
import {
  ActiveInjections,
  FaultJobList,
  ScenarioList,
  SimulationLog,
} from './simulation/SimulationLists';
import { useSimulationActions } from './simulation/useSimulationActions';
import styles from './SimulationPanel.module.css';

type Props = {
  devices: readonly DeviceSummary[];
  /** 설비 id → 최신 측정값(건물 응답 기준) */
  readings: ReadonlyMap<string, DeviceReading | null>;
  floors: readonly FloorConfig[];
  sim: SimState;
  /** false면 시연 조작을 할 수 없다 */
  enabled: boolean;
  /** 적용 · 해제 직후 화면 갱신 */
  onApplied: () => void;
  onOpenDetail: (deviceId: string) => void;
};

/** 가상 미터 시연: C4 전압 · 알람 · 통신 고장 설정과 C5 고장 주입 시험 */
export function SimulationPanel({
  devices,
  readings,
  floors,
  sim,
  enabled,
  onApplied,
  onOpenDetail,
}: Props) {
  const meters = devices.filter((d) => d.kind === 'power-meter');
  const [deviceId, setDeviceId] = useState('');
  const actions = useSimulationActions({ meters, devices, readings, enabled, onApplied });
  const floorLabel = (id: string) => floors.find((f) => f.id === id)?.label ?? id;
  const selected = meters.find((d) => d.id === deviceId) ?? meters.find(usable) ?? null;
  const active = [...sim.injections.values()].sort((a, b) => b.startAt - a.startAt);
  // C1의 온라인 전력미터를 층별로 나눠 맡긴다
  const targets = scenarioTargets(SCENARIOS.length, devices);
  const scenarios = SCENARIOS.map((s, i) => ({ ...s, deviceId: targets[i] ?? '' }));
  const { message } = actions;

  return (
    <section className={styles.panel} aria-labelledby="bms-sim-title">
      <div className={styles.head}>
        <h2 id="bms-sim-title" className={styles.title}>
          가상 미터 시연
        </h2>
        {active.length > 0 && <span className={styles.activeCount}>설정 중 {active.length}</span>}
      </div>

      {!enabled ? (
        <p className={bms.message}>이 설정은 현재 연결 방식에서 사용할 수 없습니다.</p>
      ) : (
        <>
          <ScenarioList
            scenarios={scenarios}
            devices={devices}
            injections={sim.injections}
            floorLabel={floorLabel}
            onRun={actions.runScenario}
          />
          <label className={styles.field}>
            <span className={styles.label}>대상 미터</span>
            <select
              className={styles.input}
              value={selected?.id ?? ''}
              onChange={(e) => setDeviceId(e.target.value)}
            >
              {meters.map((d) => (
                <option key={d.id} value={d.id} disabled={!usable(d)}>
                  {floorLabel(d.floorId)} · {d.name}
                  {sim.injections.has(d.id)
                    ? ' (설정 중)'
                    : d.status === 'offline'
                      ? ' (통신 끊김)'
                      : ''}
                </option>
              ))}
            </select>
          </label>
          <TwinForm
            selected={selected}
            reading={selected ? readings.get(selected.id) : null}
            onApply={(inj) => void actions.apply(inj)}
          />
          <FaultTestForm
            selected={selected}
            onStart={(device, type) => void actions.startFault(device, type)}
          />

          {message && (
            <p
              className={styles.message}
              data-tone={message.tone}
              role={message.tone === 'error' ? 'alert' : 'status'}
            >
              {message.text}
            </p>
          )}

          <ActiveInjections
            active={active}
            devices={devices}
            floorLabel={floorLabel}
            onClear={(inj) => void actions.clear(inj)}
            onClearAll={() => void actions.clearAll()}
            onOpenDetail={onOpenDetail}
          />
          <FaultJobList jobs={sim.jobs} />
          {selected && (
            <CommSwitch
              comm={sim.injections.get(selected.id)?.comm ?? 'normal'}
              disabled={!usable(selected) && !sim.injections.has(selected.id)}
              onChange={(comm) => {
                // 통신 고장이 걸리면 그 미터가 통신 끊김이 되어도 선택이 다른 미터로 넘어가지 않게 고정한다
                setDeviceId(selected.id);
                void actions.changeComm(selected, comm);
              }}
            />
          )}
          <SimulationLog log={sim.log} />
        </>
      )}
    </section>
  );
}
