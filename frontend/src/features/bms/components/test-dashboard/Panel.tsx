// 시험 측정 대시보드의 공통 틀: 패널(번호 · 제목 · 출처 태그 · 상태), 범례, D1 분석 칸 컨텍스트.

import { createContext, useContext, type ReactNode } from 'react';
import { describeApiError } from '@/shared/api/errors';
import type { TestAnalysis } from '../../testing/test-analysis';
import { ChartFrame, type ChartState } from '../ChartFrame';
import styles from '../TestDashboard.module.css';

/** measured = D1 측정 결과 · run = 실행 기록 · live = 수신값 */
type SourceKind = 'measured' | 'run' | 'live';

const SOURCE_TAG: Record<SourceKind, string> = {
  measured: '측정 결과',
  run: '실행 기록',
  live: '수신값',
};

/** D1 분석 칸(①②③⑤⑥가 함께 쓴다). 한 번만 불러 패널마다 나눠 준다 */
type AnalysisState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; analysis: TestAnalysis };
export const Analysis = createContext<AnalysisState>({ status: 'loading' });

/** 패널 상태: 값이 없으면 "측정 전"(패널을 숨긴다), 불러오는 중 · 오류는 그 자리에 알린다 */
export function Panel({
  no,
  title,
  source,
  sourceText,
  state = { kind: 'ready' },
  children,
}: {
  no: string;
  title: string;
  source: SourceKind;
  sourceText: string;
  state?: ChartState;
  children?: ReactNode;
}) {
  const before = state.kind === 'before';
  return (
    <section className={styles.panel} aria-labelledby={`td-${no}`}>
      <div className={styles.panelHead}>
        <span className={styles.no}>{no}</span>
        <h4 id={`td-${no}`} className={styles.title}>
          {title}
        </h4>
        <span className={styles.source} data-kind={before ? 'before' : source}>
          {before ? '측정 전' : SOURCE_TAG[source]}
        </span>
      </div>
      <ChartFrame state={state}>{children}</ChartFrame>
      <details className={styles.meta}>
        <summary>데이터 출처와 연결 상태</summary>
        데이터: {sourceText}
      </details>
    </section>
  );
}

/** D1 분석 칸 하나를 패널 상태로: 불러오는 중 · 오류 · 값 없음(측정 전) · 표시 */
export function analysisState(state: AnalysisState, has: (a: TestAnalysis) => boolean): ChartState {
  if (state.status === 'loading') return { kind: 'loading' };
  if (state.status === 'error') return { kind: 'error', message: state.message };
  return has(state.analysis) ? { kind: 'ready' } : { kind: 'before' };
}

/** D1 분석 칸 상태(①②③⑤⑥가 함께 쓴다) */
export function useAnalysis(): AnalysisState {
  return useContext(Analysis);
}

/** React Query 결과 → 패널이 쓰는 분석 상태 */
export function toAnalysisState(q: { data?: TestAnalysis; error: unknown }): AnalysisState {
  if (q.data) return { status: 'ready', analysis: q.data };
  if (q.error) return { status: 'error', message: describeApiError(q.error) };
  return { status: 'loading' };
}

export function Legend({ items }: { items: [string, string][] }) {
  if (items.length === 0) return null;
  return (
    <ul className={styles.legend}>
      {items.map(([kind, text]) => (
        <li key={text}>
          <span className={styles.swatch} data-kind={kind} aria-hidden />
          {text}
        </li>
      ))}
    </ul>
  );
}
