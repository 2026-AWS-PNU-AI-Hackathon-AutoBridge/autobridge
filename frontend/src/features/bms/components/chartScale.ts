// 시간축 꺾은선 그래프의 축 · 눈금 · 선 경로 계산(순수 함수). 그리기는 TimeSeriesChart가 한다.
import type { HistoryPoint } from '../dashboard-types';

export type ValidPoint = { t: number; v: number };

function niceStep(range: number, count: number): number {
  const raw = range / Math.max(1, count);
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  const s = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return s * p;
}

function formatter(step: number) {
  const digits = step < 0.1 ? 3 : step < 1 ? 2 : step < 10 ? 1 : 0;
  return new Intl.NumberFormat('ko-KR', {
    maximumFractionDigits: Math.max(digits, 0),
    minimumFractionDigits: 0,
  });
}

/** null에서 끊긴 구간들 */
function splitSegments(points: readonly HistoryPoint[], t0: number): ValidPoint[][] {
  const segments: ValidPoint[][] = [];
  let cur: ValidPoint[] = [];
  for (const p of points) {
    if (p.t < t0) continue;
    if (p.v === null) {
      if (cur.length) segments.push(cur);
      cur = [];
    } else cur.push({ t: p.t, v: p.v });
  }
  if (cur.length) segments.push(cur);
  return segments;
}

export type ChartScale = ReturnType<typeof chartScale>;

/** 그래프 크기 · 값에서 축 범위 · 눈금 · 좌표 함수 · 선과 면 경로를 만든다 */
export function chartScale(opts: {
  points: readonly HistoryPoint[];
  valid: readonly ValidPoint[];
  overlayValues: readonly number[];
  threshold?: number;
  width: number;
  height: number;
  compact: boolean;
  domain?: [number, number];
}) {
  const { points, valid, width, height, compact, domain } = opts;
  const pad = compact ? { l: 46, r: 10, t: 8, b: 20 } : { l: 56, r: 14, t: 12, b: 24 };
  const plotW = Math.max(0, width - pad.l - pad.r);
  const plotH = Math.max(0, height - pad.t - pad.b);

  const t0 = domain ? domain[0] : points[0]!.t;
  const t1 = domain ? domain[1] : points[points.length - 1]!.t;
  const span = Math.max(1, t1 - t0);

  const vs = [
    ...valid.map((p) => p.v),
    ...opts.overlayValues,
    ...(opts.threshold !== undefined ? [opts.threshold] : []),
  ];
  const vMin = Math.min(...vs);
  const vMax = Math.max(...vs);
  const range = vMax - vMin || Math.max(Math.abs(vMax) * 0.02, 1);
  const step = niceStep(range, compact ? 2 : 4);
  let lo = Math.floor(vMin / step) * step;
  let hi = Math.ceil(vMax / step) * step;
  if (lo === hi) {
    lo -= step;
    hi += step;
  }

  const x = (t: number) => pad.l + ((t - t0) / span) * plotW;
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * plotH;

  const yTicks: number[] = [];
  for (let v = lo; v <= hi + step / 1000; v += step) yTicks.push(v);
  const xCount = width > 520 ? 5 : 3;
  const xTicks = Array.from({ length: xCount }, (_, i) => t0 + (span * i) / (xCount - 1));

  const segments = splitSegments(points, t0);
  const linePath = segments
    .map((seg) =>
      seg
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`)
        .join(' '),
    )
    .join(' ');
  const base = (pad.t + plotH).toFixed(1);
  const areaPath = segments
    .filter((seg) => seg.length > 1)
    .map(
      (seg) =>
        `M${x(seg[0]!.t).toFixed(1)},${base} ` +
        seg.map((p) => `L${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ') +
        ` L${x(seg[seg.length - 1]!.t).toFixed(1)},${base} Z`,
    )
    .join(' ');

  return {
    pad,
    plotW,
    plotH,
    t0,
    t1,
    span,
    vMin,
    vMax,
    fmtY: formatter(step),
    x,
    y,
    yTicks,
    xTicks,
    linePath,
    areaPath,
  };
}

/** 겹쳐 그리는 계열의 선 경로(null에서 끊는다) */
export function overlayPath(
  points: readonly HistoryPoint[],
  t0: number,
  x: (t: number) => number,
  y: (v: number) => number,
): string {
  return points
    .filter((p) => p.t >= t0)
    .map((p, i, arr) =>
      p.v === null
        ? ''
        : `${i === 0 || arr[i - 1]!.v === null ? 'M' : 'L'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`,
    )
    .join(' ');
}
