// 가상 미터 시연 입력: 전압 · 알람 설정(C4), 고장 주입 시험(C5), 통신 고장(C4 comm).

import { useId, useState, type FormEvent } from 'react';
import {
  COMM_LABEL,
  COMM_MODES,
  FAULT_LABEL,
  FAULT_TYPES,
  type FaultType,
  type Injection,
  type MeterComm,
} from '../../simulation/sim-types';
import type { DeviceReading, DeviceSummary } from '../../types';
import bms from '../bms.module.css';
import { numberFormat } from '../MetricValue';
import styles from '../SimulationPanel.module.css';
import { buildTwin, meterVoltage, round1, usable } from './scenarios';

const ALARM_BITS = Array.from({ length: 16 }, (_, i) => i);

// C4 rampMs: 서버 가상 미터가 목표 전압까지 서서히 바꾼다
const RAMPS = [
  { ms: 0, label: '즉시' },
  { ms: 10_000, label: '10초' },
  { ms: 30_000, label: '30초' },
];

/** 전압 · 알람 설정(C4). 목표 전압을 비워 두면 지금 전압 +15%를 쓴다 */
export function TwinForm({
  selected,
  reading,
  onApply,
}: {
  selected: DeviceSummary | null;
  reading: DeviceReading | null | undefined;
  onApply: (inj: Injection | string) => void;
}) {
  const formId = useId();
  const [useVolt, setUseVolt] = useState(true);
  const [target, setTarget] = useState('');
  const [rampMs, setRampMs] = useState(10_000);
  const [bits, setBits] = useState<ReadonlySet<number>>(new Set());
  const selectedV = meterVoltage(reading);
  const suggested = selectedV !== null ? round1(selectedV * 1.15) : null;

  function toggleBit(b: number) {
    setBits((prev) => {
      const next = new Set(prev);
      if (next.has(b)) next.delete(b);
      else next.add(b);
      return next;
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const targetV = !useVolt ? null : target.trim() === '' ? (suggested ?? NaN) : Number(target);
    onApply(buildTwin(selected, reading, { targetV, rampMs, alarms: [...bits] }, Date.now()));
    setTarget('');
  }

  return (
    <form className={styles.block} onSubmit={submit} aria-labelledby={`${formId}-c4`}>
      <h3 id={`${formId}-c4`} className={styles.blockTitle}>
        전압·알람 설정
      </h3>
      <label className={styles.check}>
        <input type="checkbox" checked={useVolt} onChange={(e) => setUseVolt(e.target.checked)} />
        전압 바꾸기
      </label>
      {useVolt && (
        <div className={styles.row}>
          <label className={styles.field}>
            <span className={styles.label}>
              목표 전압 (V, 0~1,000)
              {selectedV !== null && (
                <span className={styles.hint}> · 현재 {numberFormat.format(selectedV)} V</span>
              )}
            </span>
            <input
              className={styles.input}
              type="number"
              inputMode="decimal"
              min={0}
              max={1000}
              step={0.1}
              value={target}
              placeholder={suggested !== null ? `${suggested} (현재 +15%)` : '측정값 수신 대기'}
              onChange={(e) => setTarget(e.target.value)}
            />
          </label>
          <div className={styles.field}>
            <span className={styles.label} id={`${formId}-ramp`}>
              변화 속도
            </span>
            <div className={styles.segment} role="group" aria-labelledby={`${formId}-ramp`}>
              {RAMPS.map((r) => (
                <button
                  key={r.ms}
                  type="button"
                  aria-pressed={rampMs === r.ms}
                  className={styles.segBtn}
                  onClick={() => setRampMs(r.ms)}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <fieldset className={styles.bitsField}>
        <legend className={styles.label}>알람 비트 (0~15, 켠 비트를 30527번 칸 값으로 전송)</legend>
        <div className={styles.bits}>
          {ALARM_BITS.map((b) => (
            <label key={b} className={styles.bit} data-checked={bits.has(b)}>
              <input type="checkbox" checked={bits.has(b)} onChange={() => toggleBit(b)} />
              {b}
            </label>
          ))}
        </div>
      </fieldset>
      <button type="submit" className={bms.buttonAccent} disabled={!selected || !usable(selected)}>
        가상 미터에 적용
      </button>
    </form>
  );
}

/** 고장 주입 시험(C5): 잘못된 매핑을 넣은 시험 작업을 따로 만든다 */
export function FaultTestForm({
  selected,
  onStart,
}: {
  selected: DeviceSummary | null;
  onStart: (device: DeviceSummary, type: FaultType) => void;
}) {
  const formId = useId();
  const [fault, setFault] = useState<FaultType>('SCALE');
  return (
    <div className={styles.block}>
      <h3 className={styles.blockTitle}>고장 주입 시험</h3>
      <p className={styles.note}>
        잘못된 매핑을 넣은 시험 작업을 따로 만들어, 독립 시험이 오류를 잡는지 확인합니다. 활성
        프로파일과 현재 값은 바뀌지 않습니다.
      </p>
      <fieldset className={styles.kinds}>
        <legend className={styles.label}>고장 종류</legend>
        {FAULT_TYPES.map((t) => (
          <label
            key={t}
            className={styles.kind}
            data-checked={fault === t}
            title={FAULT_LABEL[t].desc}
          >
            <input
              type="radio"
              name={`${formId}-fault`}
              checked={fault === t}
              onChange={() => setFault(t)}
            />
            <span>
              {FAULT_LABEL[t].name} <code className={styles.code}>{t}</code>
            </span>
          </label>
        ))}
      </fieldset>
      <p className={styles.note}>{FAULT_LABEL[fault].desc}</p>
      <button
        type="button"
        className={bms.button}
        disabled={!selected || !usable(selected)}
        onClick={() => selected && onStart(selected, fault)}
      >
        고장 주입 시험 시작
      </button>
    </div>
  );
}

/**
 * 예외 시험: 대상 미터의 가상 미터에 통신 고장을 건다(C4 comm).
 * 통신 끊김 · 값 이상 상태와 화면의 오류 · 빈 상태 처리를 실제 서버 흐름으로 확인한다.
 */
export function CommSwitch({
  comm,
  disabled,
  onChange,
}: {
  comm: MeterComm;
  disabled: boolean;
  onChange: (comm: MeterComm) => void;
}) {
  const id = useId();
  return (
    <fieldset className={styles.block} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
      <legend className={styles.blockTitle}>예외 시험</legend>
      <div className={styles.kinds}>
        {COMM_MODES.map((m) => (
          <label
            key={m}
            className={styles.kind}
            data-checked={comm === m}
            title={COMM_LABEL[m].desc}
          >
            <input
              type="radio"
              name={`${id}-mf`}
              checked={comm === m}
              disabled={disabled}
              onChange={() => onChange(m)}
            />
            {COMM_LABEL[m].name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
