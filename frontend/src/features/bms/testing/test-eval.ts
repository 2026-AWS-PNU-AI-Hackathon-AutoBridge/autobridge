// 연결 점검(브라우저 측정) 결과 계산과 판정. 데이터 경로가 잘 응답하는지 보는 보조 기준이고,
// 공식 시험 결과는 서버 시험 측정(D1)이 준다.

import type { DeviceReading } from '../types';
import type { DeviceTestResult, TestCheck, TestRun } from './test-types';

/** 연결 점검 판정 기준 */
export const TEST_RULE = {
  /** 응답률 하한 */
  minResponseRate: 0.95,
  /** 대표 지표 변동계수 상한(%) */
  maxCvPct: 5,
} as const;

const nf = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });

function primary(r: DeviceReading | null): number | null {
  return r?.powerKw ?? null;
}

/** 안정성 지표: 전력미터 전압 */
function stabilityValue(r: DeviceReading | null): number | null {
  return r?.voltageV ?? null;
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)] ?? null;
}

export function evaluate(run: TestRun): DeviceTestResult[] {
  return run.config.deviceIds.map((id) => {
    const info = run.devices[id] ?? { name: id, kind: 'power-meter' as const, floorId: '' };
    const samples = run.samples[id] ?? [];
    const ok = samples.filter((s) => s.ok);
    const latencies = ok.map((s) => s.latencyMs).filter((v): v is number => v !== null);
    const missing = ok.filter((s) => primary(s.reading) === null).length;
    const abnormal = samples.filter((s) => s.status === 'fault' || s.status === 'offline').length;
    const stab = ok.map((s) => stabilityValue(s.reading)).filter((v): v is number => v !== null);
    let cvPct: number | null = null;
    if (stab.length >= 2) {
      const mean = stab.reduce((a, b) => a + b, 0) / stab.length;
      const sd = Math.sqrt(stab.reduce((a, b) => a + (b - mean) ** 2, 0) / stab.length);
      cvPct = mean === 0 ? null : (sd / Math.abs(mean)) * 100;
    }
    const attempts = samples.length;
    const responseRate = attempts ? ok.length / attempts : 0;
    const cvLabel = info.kind === 'power-meter' ? '전압 변동' : '풍량 변동';

    const checks: TestCheck[] = [
      {
        label: '응답률',
        pass: attempts > 0 && responseRate >= TEST_RULE.minResponseRate,
        detail: `${nf.format(responseRate * 100)}% (기준 ${TEST_RULE.minResponseRate * 100}% 이상)`,
      },
      { label: '결측', pass: attempts > 0 && missing === 0, detail: `${missing}건 (기준 0건)` },
      {
        label: '이상 상태',
        pass: abnormal === 0,
        detail: `값 이상·통신 끊김 ${abnormal}건 (기준 0건)`,
      },
      {
        label: cvLabel,
        pass: cvPct !== null && cvPct <= TEST_RULE.maxCvPct,
        detail:
          cvPct === null
            ? '계산 불가 (값 부족)'
            : `변동계수 ${nf.format(cvPct)}% (기준 ${TEST_RULE.maxCvPct}% 이하)`,
      },
    ];

    return {
      deviceId: id,
      name: info.name,
      kind: info.kind,
      attempts,
      okCount: ok.length,
      responseRate,
      latencyAvg: latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : null,
      latencyP95: percentile(latencies, 95),
      missing,
      abnormal,
      cvPct,
      cvLabel,
      checks,
      pass: checks.every((c) => c.pass),
    };
  });
}

/** 표본 CSV */
export function testRunToCsv(run: TestRun): string {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const head = [
    '시험',
    '설비 ID',
    '설비',
    '시각',
    '응답',
    '지연(ms)',
    '상태',
    '전압V',
    '전류A',
    '전력kW',
  ];
  const rows: string[] = [head.map(esc).join(',')];
  for (const id of run.config.deviceIds) {
    for (const s of run.samples[id] ?? []) {
      const r = s.reading;
      const m = r?.kind === 'power-meter' ? r : null;
      const cells = [
        run.id,
        id,
        run.devices[id]?.name ?? id,
        new Date(s.t).toISOString(),
        s.ok ? '성공' : `실패 ${s.error ?? ''}`,
        s.latencyMs === null ? '' : s.latencyMs.toFixed(0),
        s.status ?? '',
        m?.voltageV?.toString() ?? '',
        m?.currentA?.toString() ?? '',
        m?.powerKw?.toString() ?? '',
      ];
      rows.push(cells.map(esc).join(','));
    }
  }
  return '﻿' + rows.join('\r\n');
}
