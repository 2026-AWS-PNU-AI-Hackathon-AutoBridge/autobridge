import { ScrollRegion } from '@/shared/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { HistoryPoint } from '../dashboard-types';
import { useTestRuns } from '../hooks/useTestRuns';
import { TEST_RULE, evaluate, testRunToCsv } from '../testing/test-eval';
import { testRunner } from '../testing/test-runner';
import type { TestRun } from '../testing/test-types';
import type { DeviceSummary, FloorConfig } from '../types';
import bms from './bms.module.css';
import { KIND_LABEL, numberFormat, timeFormat } from './MetricValue';
import { STATUS_LABEL } from './status';
import { StatusGlyph } from './StatusGlyph';
import styles from './TestPanel.module.css';
import { TimeSeriesChart } from './TimeSeriesChart';
import type { ControlRequest } from '../control/control-types';
import { ServerTests } from './ServerTests';
import { TestDashboard } from './test-dashboard/TestDashboard';

/**
 * measure = 시험 측정: 그래프 대시보드 + 연결 점검 실행
 * records = 검사 기록: 서버 독립 시험·정기 회귀 + 지금까지 실행한 연결 점검 이력
 */
export type TestPanelMode = 'measure' | 'records';

type Props = {
  devices: readonly DeviceSummary[];
  floors: readonly FloorConfig[];
  mode: TestPanelMode;
  /** 제어 제안(E3). 제어 감사 타임라인(⑨)이 서버 감사 기록을 함께 보여 준다 */
  requests?: readonly ControlRequest[];
};

const MODE_TITLE: Record<TestPanelMode, string> = {
  measure: '시험 측정',
  records: '검사 기록',
};

const INTERVALS = [1_000, 2_000];
const DURATIONS = [30_000, 60_000, 120_000];

/** 시험 측정: 선택한 설비를 일정 간격으로 반복 조회해 응답률·지연·결측·안정성을 잰다. */
export function TestPanel({ devices, floors, mode, requests = [] }: Props) {
  const showMeasure = mode === 'measure';
  const showRecords = mode === 'records';
  const { runs, activeId } = useTestRuns();
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const running = activeId !== null;
  const run = runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;
  const floorLabel = (id: string) => floors.find((f) => f.id === id)?.label ?? id;

  function exportCsv(r: TestRun) {
    const blob = new Blob([testRunToCsv(r)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bms-test-${r.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <div>
          <h2 className={bms.srOnly} tabIndex={-1}>
            {MODE_TITLE[mode]}
          </h2>
          <p className={styles.sub}>
            <span className={styles.ruleTag}>보조 판정 기준</span>
          </p>
        </div>
      </div>

      {showRecords && <ServerTests />}

      {showMeasure && (
        <MeasureConfig
          devices={devices}
          floors={floors}
          running={running}
          onStarted={setSelectedRunId}
        />
      )}

      {mode === 'records' && runs.length === 0 && (
        <p className={bms.message}>
          이 브라우저에서 실행한 연결 점검 기록이 없습니다. 시험 측정 화면에서 점검을 시작하면
          여기에 쌓입니다.
        </p>
      )}

      {runs.length > 0 && run && (
        <section className={styles.results} aria-labelledby="bms-test-results">
          <div className={styles.resultsHead}>
            <h3 id="bms-test-results" className={styles.blockTitle}>
              {mode === 'records' ? `연결 점검 이력 (${runs.length}건)` : '연결 점검 결과'}
            </h3>
            <label className={styles.runSelect}>
              <span className={bms.srOnly}>시험 기록 선택</span>
              <select value={run.id} onChange={(e) => setSelectedRunId(e.target.value)}>
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} · {timeFormat.format(new Date(r.startedAt))} ·{' '}
                    {r.state === 'running' ? '진행 중' : r.state === 'done' ? '완료' : '중지'}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={styles.link}
              onClick={() => exportCsv(run)}
              disabled={run.attempts === 0}
            >
              표본 CSV
            </button>
          </div>
          <RunResult run={run} floorLabel={floorLabel} />
        </section>
      )}
      {showMeasure && <TestDashboard devices={devices} requests={requests} />}
    </div>
  );
}

/** 연결 점검 설정: 설비 고르기 · 조회 간격 · 시험 시간 · 시작/중지 */
function MeasureConfig({
  devices,
  floors,
  running,
  onStarted,
}: {
  devices: readonly DeviceSummary[];
  floors: readonly FloorConfig[];
  running: boolean;
  onStarted: (runId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [intervalMs, setIntervalMs] = useState(1_000);
  const [durationMs, setDurationMs] = useState(30_000);

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function start() {
    const id = testRunner.start(
      { deviceIds: [...picked], intervalMs, durationMs },
      devices,
      queryClient,
    );
    if (id) onStarted(id);
  }

  return (
    <>
      <details className={styles.policy}>
        <summary>연결 점검 안내 · 판정 기준</summary>
        <strong>연결 점검(브라우저 측정)</strong>은 공식 시험이 아니라, 이 화면에서 데이터 경로가 잘
        응답하는지 보는 보조 도구입니다. 선택한 설비를 정해진 간격으로 반복 조회합니다. 응답률과
        지연 시간은 이 브라우저에서 측정합니다. 판정 기준(응답률 {TEST_RULE.minResponseRate * 100}%
        이상, 결측 0건, 이상 상태 0건, 변동계수 {TEST_RULE.maxCvPct}% 이하)은 연결 점검용 보조
        기준입니다. 시험 중 &ldquo;가상 미터 시연&rdquo;으로 고장을 주입하면 결과에 반영됩니다.
      </details>

      <section className={styles.config} aria-labelledby="bms-test-config">
        <h3 id="bms-test-config" className={styles.blockTitle}>
          연결 점검 설정 (브라우저 측정)
        </h3>
        <div className={styles.pickActions}>
          <button
            type="button"
            className={styles.link}
            disabled={running}
            onClick={() =>
              setPicked(new Set(devices.filter((d) => d.kind === 'power-meter').map((d) => d.id)))
            }
          >
            전력미터 전체
          </button>
          <button
            type="button"
            className={styles.link}
            disabled={running}
            onClick={() => setPicked(new Set())}
          >
            선택 해제
          </button>
          <span className={styles.pickCount}>{picked.size}대 선택</span>
        </div>
        <details className={styles.devicePicker}>
          <summary>설비 선택 · {picked.size}대 선택됨</summary>
          <div className={styles.floors}>
            {floors.map((f) => (
              <fieldset key={f.id} className={styles.floorGroup} disabled={running}>
                <legend>{f.label}</legend>
                {devices
                  .filter((d) => d.floorId === f.id)
                  .map((d) => (
                    <label key={d.id} className={styles.device} data-checked={picked.has(d.id)}>
                      <input
                        type="checkbox"
                        checked={picked.has(d.id)}
                        onChange={() => toggle(d.id)}
                      />
                      <span className={styles.deviceName}>{d.name}</span>
                      <span className={`${styles.deviceStatus} ${bms.tone}`} data-status={d.status}>
                        <StatusGlyph status={d.status} />
                        {STATUS_LABEL[d.status]}
                      </span>
                    </label>
                  ))}
              </fieldset>
            ))}
          </div>
        </details>
        <div className={styles.options}>
          <div className={styles.option}>
            <span className={styles.optionLabel} id="bms-test-interval">
              조회 간격
            </span>
            <div className={styles.segment} role="group" aria-labelledby="bms-test-interval">
              {INTERVALS.map((ms) => (
                <button
                  key={ms}
                  type="button"
                  aria-pressed={intervalMs === ms}
                  className={styles.segBtn}
                  disabled={running}
                  onClick={() => setIntervalMs(ms)}
                >
                  {ms / 1000}초
                </button>
              ))}
            </div>
          </div>
          <div className={styles.option}>
            <span className={styles.optionLabel} id="bms-test-duration">
              시험 시간
            </span>
            <div className={styles.segment} role="group" aria-labelledby="bms-test-duration">
              {DURATIONS.map((ms) => (
                <button
                  key={ms}
                  type="button"
                  aria-pressed={durationMs === ms}
                  className={styles.segBtn}
                  disabled={running}
                  onClick={() => setDurationMs(ms)}
                >
                  {ms / 1000}초
                </button>
              ))}
            </div>
          </div>
          {running ? (
            <button type="button" className={bms.button} onClick={() => testRunner.stop()}>
              점검 중지
            </button>
          ) : (
            <button
              type="button"
              className={bms.buttonAccent}
              onClick={start}
              disabled={picked.size === 0}
            >
              점검 시작
            </button>
          )}
        </div>
      </section>
    </>
  );
}

function RunResult({ run, floorLabel }: { run: TestRun; floorLabel: (id: string) => string }) {
  const results = evaluate(run);
  const expected = Math.max(1, Math.floor(run.config.durationMs / run.config.intervalMs));
  const progress = run.state === 'running' ? Math.min(100, (run.attempts / expected) * 100) : 100;
  const passed = results.filter((r) => r.pass).length;
  const [open, setOpen] = useState<string | null>(null);
  // 다른 시험 기록으로 바꾸면 열려 있던 설비가 없을 수 있다.
  const openResult = open ? (results.find((r) => r.deviceId === open) ?? null) : null;

  return (
    <div className={styles.run}>
      <div className={styles.runSummary}>
        <div
          className={styles.verdict}
          data-pass={run.state === 'running' ? 'running' : passed === results.length}
        >
          {run.state === 'running'
            ? '측정 중'
            : passed === results.length
              ? '전체 통과'
              : `${results.length - passed}대 불합격`}
        </div>
        <div className={styles.runMeta}>
          <span>
            {run.config.intervalMs / 1000}초 간격 · {run.config.durationMs / 1000}초 · 조회{' '}
            {run.attempts}회
          </span>
          <span>
            통과 {passed} / {results.length}대
          </span>
        </div>
        <div
          className={styles.progress}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress)}
          aria-label="시험 진행률"
        >
          <span style={{ width: `${progress}%` }} />
        </div>
      </div>

      <ScrollRegion label="시험 측정 표" className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">설비</th>
              <th scope="col">판정</th>
              <th scope="col">응답률</th>
              <th scope="col">평균 지연</th>
              <th scope="col">p95 지연</th>
              <th scope="col">결측</th>
              <th scope="col">이상 상태</th>
              <th scope="col">변동계수</th>
              <th scope="col">
                <span className={bms.srOnly}>그래프</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr key={r.deviceId} data-pass={r.pass}>
                <th scope="row">
                  <span className={styles.rowName}>{r.name}</span>
                  <span className={styles.rowMeta}>
                    {floorLabel(run.devices[r.deviceId]?.floorId ?? '')} · {KIND_LABEL[r.kind]}
                  </span>
                </th>
                <td>
                  <span
                    className={styles.pass}
                    data-pass={run.state === 'running' ? 'running' : r.pass}
                  >
                    {run.state === 'running' ? '측정 중' : r.pass ? '✓ 통과' : '✕ 불합격'}
                  </span>
                </td>
                <td>{r.attempts ? `${numberFormat.format(r.responseRate * 100)}%` : '—'}</td>
                <td>{r.latencyAvg === null ? '—' : `${Math.round(r.latencyAvg)} ms`}</td>
                <td>{r.latencyP95 === null ? '—' : `${Math.round(r.latencyP95)} ms`}</td>
                <td>{r.missing}</td>
                <td>{r.abnormal}</td>
                <td>{r.cvPct === null ? '—' : `${numberFormat.format(r.cvPct)}%`}</td>
                <td>
                  <button
                    type="button"
                    className={styles.link}
                    aria-expanded={open === r.deviceId}
                    onClick={() => setOpen((o) => (o === r.deviceId ? null : r.deviceId))}
                  >
                    {open === r.deviceId ? '닫기' : '상세'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>

      {openResult && (
        <DeviceTestDetail run={run} deviceId={openResult.deviceId} result={openResult} />
      )}
    </div>
  );
}

function DeviceTestDetail({
  run,
  deviceId,
  result,
}: {
  run: TestRun;
  deviceId: string;
  result: ReturnType<typeof evaluate>[number];
}) {
  const samples = run.samples[deviceId] ?? [];
  const points: HistoryPoint[] = samples.map((s) => ({
    t: s.t,
    v: s.reading?.powerKw ?? null,
  }));
  const latency: HistoryPoint[] = samples.map((s) => ({
    t: s.t,
    v: s.latencyMs === null ? null : Math.round(s.latencyMs),
  }));
  return (
    <div className={styles.detail}>
      <h4 className={styles.detailTitle}>{result.name} 판정 근거</h4>
      <ul className={styles.checks}>
        {result.checks.map((c) => (
          <li key={c.label} data-pass={c.pass}>
            <span className={styles.checkMark}>{c.pass ? '✓' : '✕'}</span>
            <span className={styles.checkLabel}>{c.label}</span>
            <span className={styles.checkDetail}>{c.detail}</span>
          </li>
        ))}
      </ul>
      <div className={styles.charts}>
        <div>
          <h5 className={styles.chartTitle}>순시 전력 (kW)</h5>
          <TimeSeriesChart points={points} label="순시 전력" unit="kW" height={150} compact />
        </div>
        <div>
          <h5 className={styles.chartTitle}>응답 지연 (ms)</h5>
          <TimeSeriesChart points={latency} label="응답 지연" unit="ms" height={150} compact />
        </div>
      </div>
    </div>
  );
}
