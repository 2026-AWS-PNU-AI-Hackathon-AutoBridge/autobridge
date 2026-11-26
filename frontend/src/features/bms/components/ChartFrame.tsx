import type { ReactNode } from 'react';
import styles from './ChartFrame.module.css';

// 공통 차트 틀. 그래프마다 "측정 전 · 불러오는 중 · 오류 · 표시" 네 상태를 같은 모양으로 보여 준다.
// 측정 결과가 없으면 예시 숫자를 그리지 않고 "측정 전"으로 둔다.

export type ChartState =
  | { kind: 'before'; reason?: string }
  | { kind: 'loading' }
  | { kind: 'error'; message: string; onRetry?: () => void }
  | { kind: 'ready' };

type Props = {
  state: ChartState;
  /** 그래프 영역 높이(px). 상태가 바뀌어도 칸 높이가 흔들리지 않게 한다. */
  minHeight?: number;
  children?: ReactNode;
};

export function ChartFrame({ state, minHeight = 160, children }: Props) {
  if (state.kind === 'ready') return <>{children}</>;

  return (
    <div
      className={styles.frame}
      style={{ minHeight }}
      data-kind={state.kind}
      role={state.kind === 'error' ? 'alert' : 'status'}
    >
      {state.kind === 'before' && (
        <>
          <strong className={styles.title}>측정 전</strong>
          <span className={styles.text}>
            {state.reason ?? '아직 시험 결과가 없습니다. 시험을 실행하면 여기에 그려집니다.'}
          </span>
        </>
      )}
      {state.kind === 'loading' && <span className={styles.text}>결과를 불러오는 중…</span>}
      {state.kind === 'error' && (
        <>
          <strong className={styles.title}>불러오지 못했습니다</strong>
          <span className={styles.text}>{state.message}</span>
          {state.onRetry && (
            <button type="button" className={styles.retry} onClick={state.onRetry}>
              다시 시도
            </button>
          )}
        </>
      )}
    </div>
  );
}
