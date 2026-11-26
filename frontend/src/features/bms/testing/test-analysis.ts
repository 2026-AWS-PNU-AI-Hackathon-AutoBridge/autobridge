// 시험 측정 대시보드(9개 그래프)가 쓰는 D1 분석 칸.
// 계약 D1 TestSummary의 accuracy · heatmap · detection · onoff · scenarios는 AI 측정(evaluation/measure.py)이
// autobridge_tests에 쓴 값을 backend가 그대로 돌려준다. 칸 안의 줄 모양은 계약이 열어 둔 곳(unknown[])이라
// 모르는 줄은 건너뛴다 — 값을 지어내지 않고, 없으면 화면은 "측정 전"으로 둔다.

import { ApiError } from '@/shared/api/errors';
import { arrayOrEmpty as list, finiteNumber as num, isObject as isObj } from '@/shared/lib/guards';

/** 고장 하나 × 검사 셋(계약 DetectRow: range · truth · physics) */
export type DetectRow = { fault: string; range: boolean; truth: boolean; physics: boolean };

export type TestAnalysis = {
  /** false = 아직 측정 기록 없음(서버 기본값) */
  measured: boolean;
  /** 정답표 대비 칸 정확도(0~1). 측정 전이면 null */
  accuracy: { value: number | null; rows: number; cells: number };
  /** 칸별 정확도 색 지도: 줄 이름 · 열 이름 · 틀린 칸 "줄-열" */
  heatmap: { rows: string[]; cols: string[]; wrong: ReadonlySet<string> };
  /** 고장 주입 탐지 */
  detection: { caught: number; total: number; matrix: DetectRow[] };
  /** 켬/끔 · 기준선 비교 줄. value가 null이면 측정 실패 */
  onoff: { name: string; value: number | null }[];
  /** 가상 미터 시나리오별 결과 */
  scenarios: { name: string; result: string; elapsedS: number | null }[];
};

/** D1 응답 → 대시보드 분석 칸. 응답 자체가 객체가 아니면 형식 오류 */
export function parseTestAnalysis(data: unknown): TestAnalysis {
  if (!isObj(data)) throw new ApiError({ kind: 'format', detail: 'D1 응답 형식이 계약과 다름' });
  const accuracy = isObj(data.accuracy) ? data.accuracy : {};
  const heatmap = isObj(data.heatmap) ? data.heatmap : {};
  const detection = isObj(data.detection) ? data.detection : {};
  const wrong = new Set<string>();
  for (const cell of list(heatmap.wrong)) {
    const [r, c] = Array.isArray(cell) ? cell : [];
    if (num(r) !== null && num(c) !== null) wrong.add(`${r}-${c}`);
  }
  return {
    measured: data.measured === true,
    accuracy: {
      value: num(accuracy.value),
      rows: num(accuracy.rows) ?? 0,
      cells: num(accuracy.cells) ?? 0,
    },
    heatmap: {
      rows: list(heatmap.rows).filter((x): x is string => typeof x === 'string'),
      cols: list(heatmap.cols).filter((x): x is string => typeof x === 'string'),
      wrong,
    },
    detection: {
      caught: num(detection.caught) ?? 0,
      total: num(detection.total) ?? 0,
      matrix: list(detection.matrix).flatMap((row): DetectRow[] =>
        isObj(row) && typeof row.fault === 'string'
          ? [
              {
                fault: row.fault,
                range: row.range === true,
                truth: row.truth === true,
                physics: row.physics === true,
              },
            ]
          : [],
      ),
    },
    onoff: list(data.onoff).flatMap((row) =>
      isObj(row) && typeof row.name === 'string' ? [{ name: row.name, value: num(row.value) }] : [],
    ),
    scenarios: list(data.scenarios).flatMap((row) =>
      isObj(row) && typeof row.name === 'string' && typeof row.result === 'string'
        ? [{ name: row.name, result: row.result, elapsedS: num(row.elapsedS) }]
        : [],
    ),
  };
}
