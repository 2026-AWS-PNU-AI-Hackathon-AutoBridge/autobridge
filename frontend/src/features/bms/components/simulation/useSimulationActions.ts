import { useEffect, useState } from 'react';
import { describeApiError } from '@/shared/api/errors';
import { isAbortError } from '@/shared/lib/abort';
import {
  applyTwin,
  clearAllTwins,
  clearTwin,
  setMeterComm,
  startFault as startFaultTest,
  syncTwins,
} from '../../simulation/sim-service';
import {
  COMM_LABEL,
  type FaultType,
  type Injection,
  type MeterComm,
} from '../../simulation/sim-types';
import type { DeviceReading, DeviceSummary } from '../../types';
import { buildTwin, meterVoltage, round1, type Scenario } from './scenarios';

type SimMessage = { tone: 'ok' | 'error'; text: string };

/**
 * 가상 미터 시연 조작(C4 · C5 · C7)과 그 결과 문장. 화면을 열면 서버 가상 미터(C7)에서 적용 중인 설정을
 * 다시 읽는다 — 통신 끊김 설비도 넣는다(네트워크 오류를 건 미터가 끊김이 되면서 빠지면 "정상"으로 되돌릴 수 없다).
 */
export function useSimulationActions({
  meters,
  devices,
  readings,
  enabled,
  onApplied,
}: {
  meters: readonly DeviceSummary[];
  devices: readonly DeviceSummary[];
  readings: ReadonlyMap<string, DeviceReading | null>;
  enabled: boolean;
  onApplied: () => void;
}) {
  const [message, setMessage] = useState<SimMessage | null>(null);
  const fail = (error: unknown) => setMessage({ tone: 'error', text: describeApiError(error) });

  const meterKey = meters.map((d) => `${d.id}\t${d.name}`).join('\n');
  useEffect(() => {
    if (!enabled || !meterKey) return;
    const controller = new AbortController();
    const list = meterKey.split('\n').map((line) => {
      const [id = '', name = ''] = line.split('\t');
      return { id, name };
    });
    syncTwins(list, controller.signal).catch((error: unknown) => {
      if (isAbortError(error)) return;
      setMessage({
        tone: 'error',
        text: `서버 가상 미터 상태를 읽지 못했습니다: ${describeApiError(error)}`,
      });
    });
    return () => controller.abort();
  }, [meterKey, enabled]);

  async function apply(inj: Injection | string) {
    if (typeof inj === 'string') return setMessage({ tone: 'error', text: inj });
    let applied: Injection;
    try {
      applied = await applyTwin(inj);
    } catch (error) {
      return fail(error);
    }
    setMessage({
      tone: 'ok',
      text: `${applied.deviceName}: 서버 가상 미터에 ${applied.summary} 적용했습니다. 값은 다음 갱신에 반영됩니다.`,
    });
    onApplied();
  }

  async function startFault(device: DeviceSummary, type: FaultType) {
    try {
      const job = await startFaultTest(device, type, Date.now());
      setMessage({
        tone: 'ok',
        text: `${device.name}: 고장 주입 시험 ${job.jobId}(${type})을 시작했습니다. 활성 프로파일과 현재 값은 바뀌지 않습니다.`,
      });
    } catch (error) {
      fail(error);
    }
  }

  function runScenario(s: Scenario) {
    const device = devices.find((d) => d.id === s.deviceId);
    if (!device) return;
    if (s.kind === 'fault') return void startFault(device, s.fault);
    const reading = readings.get(device.id);
    const fromV = meterVoltage(reading);
    const opts =
      s.kind === 'volt'
        ? { targetV: fromV === null ? NaN : round1(fromV * s.ratio), rampMs: s.rampMs, alarms: [] }
        : { targetV: null, rampMs: 0, alarms: s.bits };
    void apply(buildTwin(device, reading, opts, Date.now()));
  }

  async function clear(inj: Injection) {
    try {
      await clearTwin(inj, Date.now());
    } catch (error) {
      return fail(error);
    }
    setMessage({
      tone: 'ok',
      text: `${inj.deviceName}: 서버 가상 미터를 원래 값(기준 전압 · 알람 비트 0 · 통신 정상)으로 되돌렸습니다.`,
    });
    onApplied();
  }

  async function changeComm(device: DeviceSummary, comm: MeterComm) {
    try {
      await setMeterComm(device, comm, Date.now());
    } catch (error) {
      return fail(error);
    }
    setMessage({
      tone: 'ok',
      text:
        comm === 'normal'
          ? `${device.name}: 가상 미터 통신을 정상으로 되돌렸습니다.`
          : `${device.name}: 가상 미터에 통신 고장 "${COMM_LABEL[comm].name}"을 걸었습니다. ${COMM_LABEL[comm].desc}.`,
    });
    onApplied();
  }

  async function clearAll() {
    try {
      await clearAllTwins(Date.now());
      setMessage({ tone: 'ok', text: '모든 설정을 원래 값으로 되돌렸습니다.' });
    } catch (error) {
      fail(error);
    }
    onApplied();
  }

  return { message, apply, startFault, runScenario, clear, changeComm, clearAll };
}
