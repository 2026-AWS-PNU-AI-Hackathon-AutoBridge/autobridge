import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ScrollRegion } from '@/shared/ui';
import type { HistoryPoint } from '../dashboard-types';
import { chartScale, overlayPath, type ChartScale, type ValidPoint } from './chartScale';
import styles from './TimeSeriesChart.module.css';

type Overlay = {
  points: readonly HistoryPoint[];
  label: string;
  kind: 'line' | 'dots';
  tone: ChartTone;
};

type Props = {
  points: readonly HistoryPoint[];
  /** 화면 낭독기·툴팁용 이름 (예: "순시 전력") */
  label: string;
  unit: string;
  height?: number;
  /** x축 범위 [시작, 끝] (ms). 없으면 첫 점~마지막 점 */
  domain?: [number, number];
  compact?: boolean;
  /** 점이 없을 때 문구 */
  emptyText?: string;
  /** 주 계열 표시 방식 (기본 선) */
  mainStyle?: 'line' | 'dots';
  /** 함께 그릴 추가 계열 (y축 범위에 포함, 툴팁은 주 계열만) */
  overlays?: readonly Overlay[];
  /** 세로 표시선 (예: "Agent 수리") */
  markers?: readonly { t: number; label: string }[];
  /** 강조 구간 (예: "고장 주입") */
  bands?: readonly { from: number; to: number; label: string }[];
  /** 기준선 (예: 역률 0.85) */
  threshold?: { v: number; label: string };
};

export type ChartTone = 'accent' | 'muted' | 'warning' | 'normal' | 'fault';

const timeTick = new Intl.DateTimeFormat('ko-KR', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const valueFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });

/** 그래프 폭(ResizeObserver) */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(
      ([entry]) => entry && setWidth(Math.round(entry.contentRect.width)),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * 시간축 꺾은선 그래프(SVG). 마우스·키보드(←/→)로 지점 값을 볼 수 있다. 값이 없는 지점에서 선을 끊는다.
 * 그림(role="img") 바깥에 짚은 값을 알리는 문장과 "값 표로 보기"를 둔다 — img 안의 글은 낭독기가 읽지 않을 수 있다.
 */
export function TimeSeriesChart(props: Props) {
  const { points, label, unit, height = 180, compact = false, emptyText } = props;
  const [wrapRef, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);

  const valid = points.filter((p): p is ValidPoint => p.v !== null);

  if (valid.length < 2) {
    return (
      <div ref={wrapRef} className={styles.empty} style={{ height }}>
        {emptyText ??
          (valid.length === 1 ? '추이 수집 중 (다음 수신 후 표시)' : '표시할 값이 없습니다')}
      </div>
    );
  }

  const scale = chartScale({
    points,
    valid,
    overlayValues: (props.overlays ?? []).flatMap((o) =>
      o.points.map((p) => p.v).filter((v): v is number => v !== null),
    ),
    threshold: props.threshold?.v,
    width,
    height,
    compact,
    domain: props.domain,
  });
  const { t0, t1, span, pad, plotW, x, y } = scale;
  const last = valid[valid.length - 1]!;
  const hp = hover !== null ? valid[Math.min(hover, valid.length - 1)] : null;

  function nearestIndex(clientX: number): number {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return valid.length - 1;
    const tAt = t0 + ((clientX - rect.left - pad.l) / Math.max(1, plotW)) * span;
    let best = 0;
    for (let i = 1; i < valid.length; i++) {
      if (Math.abs(valid[i]!.t - tAt) < Math.abs(valid[best]!.t - tAt)) best = i;
    }
    return best;
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const lastIdx = valid.length - 1;
    if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? lastIdx + 1) - 1));
    else if (e.key === 'ArrowRight') setHover((h) => Math.min(lastIdx, (h ?? lastIdx - 1) + 1));
    else if (e.key === 'Home') setHover(0);
    else if (e.key === 'End') setHover(lastIdx);
    else if (e.key === 'Escape') setHover(null);
    else return;
    e.preventDefault();
  }

  const summary = `${label} 추이: ${timeTick.format(t0)}~${timeTick.format(t1)}, 최저 ${valueFormat.format(scale.vMin)} ${unit}, 최고 ${valueFormat.format(scale.vMax)} ${unit}, 현재 ${valueFormat.format(last.v)} ${unit}. 왼쪽·오른쪽 화살표로 지점 값을 볼 수 있습니다.`;
  const hoverText = hp
    ? `${timeTick.format(hp.t)} ${label} ${valueFormat.format(hp.v)} ${unit}`
    : '';
  const tipLeft = hp ? x(hp.t) : 0;

  return (
    <div className={styles.root}>
      {/* 방향키로 값을 하나씩 짚어 읽을 수 있게 차트가 포커스와 키 입력을 받는다 */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={wrapRef}
        className={styles.wrap}
        style={{ height }}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        role="img"
        aria-label={summary}
        onPointerMove={(e: PointerEvent<HTMLDivElement>) => setHover(nearestIndex(e.clientX))}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKeyDown}
        onBlur={() => setHover(null)}
      >
        {width > 0 && (
          <ChartSvg {...props} scale={scale} valid={valid} last={last} hp={hp} width={width} />
        )}
        {hp && (
          <div
            className={styles.tip}
            aria-hidden
            data-flip={tipLeft > width - 150}
            style={{ left: tipLeft, top: Math.max(0, y(hp.v) - 46) }}
          >
            <span className={styles.tipTime}>{timeTick.format(hp.t)}</span>
            <span className={styles.tipValue}>
              {valueFormat.format(hp.v)}
              <span className={styles.tipUnit}>{unit}</span>
            </span>
          </div>
        )}
      </div>
      <span className={styles.srOnly} aria-live="polite">
        {hoverText}
      </span>
      <ValueTable label={label} unit={unit} points={valid} />
    </div>
  );
}

/** 그래프 값을 표로 본다. 표는 펼쳤을 때만 그린다(기록이 길어도 화면이 무거워지지 않게) */
function ValueTable({
  label,
  unit,
  points,
}: {
  label: string;
  unit: string;
  points: readonly ValidPoint[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className={styles.table} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>값 표로 보기</summary>
      {open && (
        <ScrollRegion label={`${label} 값 표`} className={`ab-tablewrap ${styles.tableWrap}`}>
          <table>
            <caption className={styles.srOnly}>
              {label} 값 ({unit})
            </caption>
            <thead>
              <tr>
                <th scope="col">시각</th>
                <th scope="col">
                  {label} ({unit})
                </th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.t}>
                  <td>{timeTick.format(p.t)}</td>
                  <td>{valueFormat.format(p.v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
    </details>
  );
}

/** 축 · 눈금 · 구간 · 기준선 · 선 · 표시선을 그린다(낭독기에는 숨김 — 요약은 바깥 img 이름이 맡는다) */
function ChartSvg({
  scale,
  valid,
  last,
  hp,
  width,
  height = 180,
  unit,
  mainStyle = 'line',
  overlays = [],
  markers = [],
  bands = [],
  threshold,
}: Props & {
  scale: ChartScale;
  valid: readonly ValidPoint[];
  last: ValidPoint;
  hp: ValidPoint | null | undefined;
  width: number;
}) {
  const gradId = useId();
  const { pad, plotW, plotH, t0, x, y } = scale;
  return (
    <svg className={styles.svg} width={width} height={height} aria-hidden focusable="false">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: 'var(--bms-accent)', stopOpacity: 0.22 }} />
          <stop offset="100%" style={{ stopColor: 'var(--bms-accent)', stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      {scale.yTicks.map((v) => (
        <g key={v}>
          <line className={styles.grid} x1={pad.l} x2={pad.l + plotW} y1={y(v)} y2={y(v)} />
          <text className={styles.yLabel} x={pad.l - 8} y={y(v)} dy="0.32em" textAnchor="end">
            {scale.fmtY.format(v)}
          </text>
        </g>
      ))}
      {scale.xTicks.map((t, i) => (
        <text
          key={t}
          className={styles.xLabel}
          x={x(t)}
          y={height - 6}
          textAnchor={i === 0 ? 'start' : i === scale.xTicks.length - 1 ? 'end' : 'middle'}
        >
          {timeTick.format(t)}
        </text>
      ))}
      <text className={styles.unitLabel} x={pad.l - 8} y={pad.t - 2} textAnchor="end">
        {unit}
      </text>
      {bands.map((b) => (
        <g key={`${b.from}-${b.label}`}>
          <rect
            className={styles.band}
            x={Math.max(pad.l, x(b.from))}
            y={pad.t}
            width={Math.max(0, Math.min(pad.l + plotW, x(b.to)) - Math.max(pad.l, x(b.from)))}
            height={plotH}
          />
          <text className={styles.markLabel} x={Math.max(pad.l, x(b.from)) + 4} y={pad.t + 12}>
            {b.label}
          </text>
        </g>
      ))}
      {threshold && (
        <g>
          <line
            className={styles.threshold}
            x1={pad.l}
            x2={pad.l + plotW}
            y1={y(threshold.v)}
            y2={y(threshold.v)}
          />
          <text
            className={styles.markLabel}
            x={pad.l + plotW - 4}
            y={y(threshold.v) - 4}
            textAnchor="end"
          >
            {threshold.label}
          </text>
        </g>
      )}
      {mainStyle === 'line' && <path d={scale.areaPath} fill={`url(#${gradId})`} />}
      {mainStyle === 'line' && <path className={styles.line} d={scale.linePath} />}
      {mainStyle === 'dots' &&
        valid
          .filter((p) => p.t >= t0)
          .map((p) => (
            <circle
              key={p.t}
              className={styles.dot}
              data-tone="accent"
              cx={x(p.t)}
              cy={y(p.v)}
              r={2.6}
            />
          ))}
      {overlays.map((o) => (
        <g key={o.label}>
          {o.kind === 'line' ? (
            <path
              className={styles.overlayLine}
              data-tone={o.tone}
              d={overlayPath(o.points, t0, x, y)}
            />
          ) : (
            o.points
              .filter((p): p is ValidPoint => p.v !== null && p.t >= t0)
              .map((p) => (
                <circle
                  key={p.t}
                  className={styles.dot}
                  data-tone={o.tone}
                  cx={x(p.t)}
                  cy={y(p.v)}
                  r={2.6}
                />
              ))
          )}
        </g>
      ))}
      {markers.map((m) => (
        <g key={`${m.t}-${m.label}`}>
          <line className={styles.marker} x1={x(m.t)} x2={x(m.t)} y1={pad.t} y2={pad.t + plotH} />
          <text className={styles.markLabel} x={x(m.t) + 4} y={pad.t + plotH - 6}>
            {m.label}
          </text>
        </g>
      ))}
      {mainStyle === 'line' && (
        <circle className={styles.lastDot} cx={x(last.t)} cy={y(last.v)} r={3.5} />
      )}
      {hp && (
        <g>
          <line className={styles.cross} x1={x(hp.t)} x2={x(hp.t)} y1={pad.t} y2={pad.t + plotH} />
          <circle className={styles.hoverDot} cx={x(hp.t)} cy={y(hp.v)} r={4.5} />
        </g>
      )}
    </svg>
  );
}
