import { describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import { ApiError } from '@/shared/api/errors';
import { parseTestAnalysis } from './test-analysis';

describe('D1 분석 칸 → 시험 측정 대시보드', () => {
  it('측정 전(계약 예시)은 빈 칸 그대로 — 지어낸 값이 없다', () => {
    const a = parseTestAnalysis(examples.public.D1.response);
    expect(a.measured).toBe(false);
    expect(a.detection.matrix).toEqual([]);
    expect(a.heatmap.rows).toEqual([]);
    expect(a.onoff).toEqual([]);
    expect(a.scenarios).toEqual([]);
  });

  it('AI 측정(evaluation/measure.py)이 쓴 줄 모양을 읽고, 모르는 줄은 건너뛴다', () => {
    const a = parseTestAnalysis({
      ...examples.public.D1.response,
      measured: true,
      accuracy: { value: 0.95, rows: 2, cells: 14 },
      heatmap: { rows: ['30001', '30003'], cols: ['번호', '배율'], wrong: [[1, 1], 'x'] },
      detection: {
        caught: 1,
        total: 2,
        matrix: [
          { fault: 'word_swap', range: false, truth: true, physics: true },
          { fault: 'scale', range: false, truth: false, physics: false },
          { nope: true },
        ],
      },
      onoff: [{ name: '가상 미터 시험 켬 · 고장 탐지', value: 5 }, { name: 1 }],
      scenarios: [{ name: '정상', result: 'pass', elapsedS: 1.2, costUsd: 0 }],
    });
    expect(a.accuracy.value).toBe(0.95);
    expect([...a.heatmap.wrong]).toEqual(['1-1']);
    expect(a.detection.matrix).toHaveLength(2);
    expect(a.detection.matrix[0]).toEqual({
      fault: 'word_swap',
      range: false,
      truth: true,
      physics: true,
    });
    expect(a.onoff).toEqual([{ name: '가상 미터 시험 켬 · 고장 탐지', value: 5 }]);
    expect(a.scenarios).toEqual([{ name: '정상', result: 'pass', elapsedS: 1.2 }]);
  });

  it('응답이 객체가 아니면 형식 오류', () => {
    expect(() => parseTestAnalysis(null)).toThrow(ApiError);
  });
});
