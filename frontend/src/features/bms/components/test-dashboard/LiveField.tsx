/* ⑦ 가상 현장 실시간 1초 (C2) */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { describeApiError } from '@/shared/api/errors';
import { readingQuery } from '@/shared/api/queries';
import type { HistoryPoint } from '../../dashboard-types';
import { readingFromApi } from '../../model/devices';
import type { DeviceSummary } from '../../types';
import bms from '../bms.module.css';
import styles from '../TestDashboard.module.css';
import { TimeSeriesChart } from '../TimeSeriesChart';
import { Legend, Panel } from './Panel';

type LiveSeries = { id: string; name: string; points: HistoryPoint[] };
type LiveData = { series: LiveSeries[]; latencyMs: number };

/** 한 줄에 남기는 표본 수(1초 간격이면 1분) */
const KEEP = 60;

/** 서로 다른 층의 전력미터 3대 (통신 끊김 제외) */
function pickMeters(devices: readonly DeviceSummary[]): DeviceSummary[] {
  const picked: DeviceSummary[] = [];
  for (const d of devices) {
    if (d.kind !== 'power-meter' || d.status === 'offline') continue;
    if (picked.some((p) => p.floorId === d.floorId)) continue;
    picked.push(d);
    if (picked.length === 3) break;
  }
  return picked;
}

/**
 * 고른 미터의 C2를 1초마다 캐시를 거치지 않고 새로 받아 전압을 쌓는다. 한 번의 왕복 시간(브라우저 측정)도 잰다.
 * 쌓은 값은 이 조회의 캐시에 둔다(앞 응답에 이어 붙임).
 */
function useLiveField(picked: readonly DeviceSummary[]) {
  const client = useQueryClient();
  const ids = picked.map((d) => d.id);
  const key = ['bms', 'live-field', ...ids] as const;
  return useQuery({
    queryKey: key,
    queryFn: async (): Promise<LiveData> => {
      const started = performance.now();
      const readings = await Promise.all(
        ids.map((id) => client.fetchQuery({ ...readingQuery(id), staleTime: 0 })),
      );
      const latencyMs = Math.round(performance.now() - started);
      const t = Date.now();
      const prev = client.getQueryData<LiveData>(key)?.series ?? [];
      const series = picked.map((d, i) => {
        const r = readings[i];
        const v = r ? readingFromApi(r).voltageV : null;
        const old = prev.find((s) => s.id === d.id)?.points ?? [];
        return { id: d.id, name: d.name, points: [...old, { t, v }].slice(-KEEP) };
      });
      return { series, latencyMs };
    },
    enabled: ids.length > 0,
    refetchInterval: 1_000,
    retry: false,
  });
}

export function LiveField({ devices }: { devices: readonly DeviceSummary[] }) {
  const picked = pickMeters(devices);
  const live = useLiveField(picked);
  const series = live.data?.series ?? [];
  const latency = live.data?.latencyMs ?? null;
  const error = live.error ? describeApiError(live.error) : null;
  const [main, ...rest] = series;
  const tones = ['normal', 'warning'] as const;
  return (
    <Panel
      no="⑦"
      title="가상 현장 실시간 1초"
      source="live"
      sourceText={`최신 측정값 1초 수신 · 미터 ${picked.length}대 전압`}
    >
      {main ? (
        <TimeSeriesChart
          points={main.points}
          label={`${main.name} 전압`}
          unit="V"
          height={180}
          compact
          overlays={rest.map((s, i) => ({
            points: s.points,
            label: s.name,
            kind: 'line' as const,
            tone: tones[i % tones.length]!,
          }))}
        />
      ) : (
        <p className={bms.message}>
          {picked.length === 0 ? '표시할 미터가 없습니다.' : '수신 대기 중…'}
        </p>
      )}
      <Legend
        items={series.map(
          (s, i) => [i === 0 ? 'line-accent' : `line-${tones[i - 1]}`, s.name] as [string, string],
        )}
      />
      <p className={styles.caption}>
        수신 지연(브라우저 측정) {latency === null ? '—' : `${latency} ms`} · 탭을 숨기면 멈춤
        {error ? ` · 오류: ${error}` : ''}
      </p>
    </Panel>
  );
}
