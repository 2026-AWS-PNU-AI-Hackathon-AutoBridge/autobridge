/* ① 참값 vs 읽은 값 (C3 전압 기록 + C7 가상 미터 목표 전압) */

import { describeApiError } from '@/shared/api/errors';
import { useDeviceHistory, useTwinTarget } from '../../api/queries';
import type { DeviceSummary } from '../../types';
import type { ChartState } from '../ChartFrame';
import { TimeSeriesChart } from '../TimeSeriesChart';
import { Legend, Panel } from './Panel';

/** 측정값을 다시 받는 주기 */
const REFRESH_MS = 30_000;

export function TruthVsRead({ meter }: { meter: DeviceSummary | null }) {
  const id = meter?.id ?? null;
  const history = useDeviceHistory(id, 'volt', '30m', REFRESH_MS);
  // 가상 미터가 아니면(C7 409) · 못 읽으면 참값 선 없이 읽은 값만 그린다
  const twin = useTwinTarget(id, REFRESH_MS);
  const read = history.data?.points ?? [];
  const chart: ChartState = !meter
    ? { kind: 'before', reason: '통신 중인 전력미터가 없습니다.' }
    : history.isError
      ? { kind: 'error', message: describeApiError(history.error) }
      : !history.data || twin.isPending
        ? { kind: 'loading' }
        : read.length === 0
          ? { kind: 'before' }
          : { kind: 'ready' };
  const ready = chart.kind === 'ready' ? { read, target: twin.data ?? null } : null;
  return (
    <Panel
      no="①"
      title="참값 vs 읽은 값"
      source="live"
      sourceText={`${meter?.name ?? '미터'} 전압 — 읽은 값(최근 30분, 10초 평균) · 참값 = 가상 미터 목표 전압`}
      state={chart}
    >
      {ready && (
        <>
          <TimeSeriesChart
            points={ready.read}
            mainStyle="dots"
            label="읽은 값"
            unit="V"
            height={180}
            compact
            threshold={
              ready.target === null ? undefined : { v: ready.target, label: '참값(가상 미터 목표)' }
            }
          />
          <Legend
            items={[
              ['dot-accent', '읽은 값(점)'],
              ...(ready.target === null
                ? []
                : ([['line-muted', '참값: 가상 미터 목표 전압']] as [string, string][])),
            ]}
          />
        </>
      )}
    </Panel>
  );
}
