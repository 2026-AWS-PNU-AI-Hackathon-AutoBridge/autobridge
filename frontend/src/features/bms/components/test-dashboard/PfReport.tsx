/* ⑧ 진단 리포트 · 역률 (C3 역률 24시간 + E5 경보 알림) */

import { describeApiError } from '@/shared/api/errors';
import { useDeviceHistory, useNotificationFeed } from '../../api/queries';
import type { DeviceSummary } from '../../types';
import type { ChartState } from '../ChartFrame';
import { timeFormat } from '../MetricValue';
import styles from '../TestDashboard.module.css';
import { TimeSeriesChart } from '../TimeSeriesChart';
import { Panel } from './Panel';

/** 역률 경보 기준(infra ops 스택 CloudWatch 경보 PF_MIN) */
const PF_MIN = 0.9;

export function PfReport({ meter }: { meter: DeviceSummary | null }) {
  const id = meter?.id ?? null;
  const history = useDeviceHistory(id, 'pf', '24h');
  // 그 설비의 경보 알림(E5) 시각을 표시한다. 알림을 못 읽어도 추세는 그린다
  const notes = useNotificationFeed();
  const series = history.data?.points ?? [];
  const alarms = notes
    .filter((n) => n.kind === 'alarm' && n.deviceId === id)
    .map((n) => Date.parse(n.at))
    .filter((t) => Number.isFinite(t));
  const chart: ChartState = !meter
    ? { kind: 'before', reason: '통신 중인 전력미터가 없습니다.' }
    : history.isError
      ? { kind: 'error', message: describeApiError(history.error) }
      : !history.data
        ? { kind: 'loading' }
        : series.length === 0
          ? { kind: 'before' }
          : { kind: 'ready' };
  const ready = chart.kind === 'ready' ? { series, alarms } : null;
  const first = ready?.series[0]?.t ?? 0;
  const markers = (ready?.alarms ?? [])
    .filter((t) => t >= first)
    .slice(0, 5)
    .map((t) => ({ t, label: '경보 알림' }));
  const crossAt = ready?.series.find((p) => p.v !== null && p.v < PF_MIN)?.t ?? null;
  return (
    <Panel
      no="⑧"
      title="진단 리포트 · 역률"
      source="live"
      sourceText={`${meter?.name ?? '미터'} 역률 최근 24시간 · 경보 알림`}
      state={chart}
    >
      {ready && (
        <>
          <TimeSeriesChart
            points={ready.series}
            label="역률"
            unit="PF"
            height={180}
            compact
            threshold={{ v: PF_MIN, label: `기준 ${PF_MIN}` }}
            markers={markers}
          />
          <p className={styles.caption}>
            기준 아래로 내려간 시점: {crossAt ? timeFormat.format(new Date(crossAt)) : '—'} · 경보
            알림 {ready.alarms.length}건
          </p>
        </>
      )}
    </Panel>
  );
}
