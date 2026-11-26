// A6 수리 기록 → 타임라인 막대 위치(0~100%).
// 계약 A6은 시도 안 오프셋(startMs)과 걸린 시간(durMs)만 준다. 시도를 차례로 이어 붙여 한 줄로 그린다.

import type { AgentSpan, AgentTrace } from './agent-types';

type TimelineBar = { span: AgentSpan; left: number; width: number };

/** 막대가 너무 얇아 보이지 않게 하는 최소 폭(%) */
const MIN_WIDTH = 1.5;

/** 시도별 오프셋(startMs)을 시도 순서대로 이어 붙인다 */
function relative(spans: readonly AgentSpan[]): { a: number; b: number }[] {
  const out: { a: number; b: number }[] = [];
  let base = 0;
  let attempt: number | undefined;
  let attemptEnd = 0;
  for (const s of spans) {
    if (s.attempt !== attempt) {
      base = attemptEnd;
      attempt = s.attempt;
    }
    const start = s.startMs;
    const end = start + Math.max(0, s.durationMs);
    attemptEnd = Math.max(attemptEnd, base + end);
    out.push({ a: base + start, b: base + end });
  }
  return out;
}

export function traceTimeline(trace: AgentTrace): { bars: TimelineBar[]; totalMs: number } {
  if (trace.spans.length === 0) return { bars: [], totalMs: 0 };
  const times = relative(trace.spans);
  const t0 = Math.min(...times.map((t) => t.a));
  const t1 = Math.max(...times.map((t) => t.b));
  const total = Math.max(1, t1 - t0);
  return {
    totalMs: t1 - t0,
    bars: trace.spans.map((span, i) => {
      const t = times[i]!;
      return {
        span,
        left: ((t.a - t0) / total) * 100,
        width: Math.max(MIN_WIDTH, ((t.b - t.a) / total) * 100),
      };
    }),
  };
}
