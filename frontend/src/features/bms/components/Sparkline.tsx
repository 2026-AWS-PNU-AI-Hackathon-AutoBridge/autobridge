import type { HistoryPoint } from '../dashboard-types';
import { numberFormat } from './MetricValue';
import styles from './Sparkline.module.css';

type Props = {
  points: readonly HistoryPoint[];
  /** 화면 낭독기용 이름(예: "4층 순시 전력") */
  label: string;
  unit: string;
  height?: number;
  /** 최저·최고 값을 오른쪽에 표시 */
  showRange?: boolean;
  /** 부모 높이를 채운다(height는 최소 높이가 됨). 부모 높이가 정해지지 않으면 height와 같다. */
  fill?: boolean;
};

function stats(points: readonly HistoryPoint[]) {
  const values = points.map((p) => p.v).filter((v): v is number => v !== null);
  if (values.length === 0) return null;
  return {
    min: Math.min(...values),
    max: Math.max(...values),
    last: values[values.length - 1]!,
    count: values.length,
  };
}

/** 순수 SVG 꺾은선. 값이 없는(null) 지점에서 선을 끊는다. 축과 격자는 최소로 둔다. */
export function Sparkline({
  points,
  label,
  unit,
  height = 40,
  showRange = false,
  fill = false,
}: Props) {
  const s = stats(points);
  if (!s || points.length < 2 || s.count < 2) {
    return (
      <div className={styles.empty} style={fill ? { minHeight: height } : { height }}>
        {s ? '추이 수집 중 (다음 갱신 후 표시)' : '값 없음'}
      </div>
    );
  }

  const t0 = points[0]!.t;
  const t1 = points[points.length - 1]!.t;
  const span = Math.max(1, t1 - t0);
  const pad = (s.max - s.min) * 0.15 || Math.max(Math.abs(s.max) * 0.02, 1);
  const lo = s.min - pad;
  const hi = s.max + pad;
  const x = (t: number) => ((t - t0) / span) * 100;
  const y = (v: number) => 100 - ((v - lo) / (hi - lo)) * 100;

  // null에서 끊긴 구간들
  const segments: HistoryPoint[][] = [];
  let current: HistoryPoint[] = [];
  for (const p of points) {
    if (p.v === null) {
      if (current.length) segments.push(current);
      current = [];
    } else {
      current.push(p);
    }
  }
  if (current.length) segments.push(current);

  const line = segments
    .map((seg) =>
      seg
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.t).toFixed(2)},${y(p.v as number).toFixed(2)}`)
        .join(' '),
    )
    .join(' ');
  const area = segments
    .filter((seg) => seg.length > 1)
    .map((seg) => {
      const first = seg[0]!;
      const last = seg[seg.length - 1]!;
      const body = seg.map((p) => `L${x(p.t).toFixed(2)},${y(p.v as number).toFixed(2)}`).join(' ');
      return `M${x(first.t).toFixed(2)},100 ${body} L${x(last.t).toFixed(2)},100 Z`;
    })
    .join(' ');

  const lastPoint = [...points].reverse().find((p) => p.v !== null) as HistoryPoint;
  const minutes = Math.max(1, Math.round(span / 60_000));
  const summary = `${label}: 최근 약 ${minutes}분, 최저 ${numberFormat.format(s.min)} ${unit}, 최고 ${numberFormat.format(s.max)} ${unit}, 현재 ${numberFormat.format(s.last)} ${unit}`;

  return (
    <div className={styles.wrap} data-range={showRange} data-fill={fill || undefined}>
      <div
        className={styles.plot}
        style={fill ? { minHeight: height } : { height }}
        role="img"
        aria-label={summary}
      >
        <svg
          className={styles.svg}
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden
          focusable="false"
        >
          <path className={styles.area} d={area} />
          <path className={styles.line} d={line} />
        </svg>
        <span
          className={styles.dot}
          aria-hidden
          style={{ left: `${x(lastPoint.t)}%`, top: `${y(lastPoint.v as number)}%` }}
        />
      </div>
      {showRange && (
        <div className={styles.range} aria-hidden>
          <span>{numberFormat.format(s.max)}</span>
          <span>{numberFormat.format(s.min)}</span>
        </div>
      )}
    </div>
  );
}
