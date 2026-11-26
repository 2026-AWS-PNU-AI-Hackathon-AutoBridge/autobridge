import { describeApiError } from '@/shared/api/errors';
import { safeHttpUrl } from '@/shared/lib/safeUrl';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  JOB_STATUS_LABEL,
  stageLabel,
  type AgentJob,
  type AgentSpan,
  type AgentTrace,
  type JobStatus,
} from '../agent/agent-types';
import { useAgentJobs, useJobTrace } from '../api/queries';
import styles from './AgentPanel.module.css';
import bms from './bms.module.css';
import { timeFormat } from './MetricValue';

type Group = 'all' | 'progress' | 'review' | 'done' | 'failed';

const GROUP_LABEL: Record<Group, string> = {
  all: '전체',
  progress: '처리 중',
  review: '검토',
  done: '승인·완료',
  failed: '실패',
};

const GROUP_OF: Record<JobStatus, Exclude<Group, 'all'>> = {
  queued: 'progress',
  running: 'progress',
  repairing: 'progress',
  review: 'review',
  needs_human: 'review',
  approved: 'done',
  done: 'done',
  failed: 'failed',
};
const groupOf = (s: JobStatus) => GROUP_OF[s];

/** 묶음별 색(AgentPanel.module.css의 data-status 색) */
const TONE: Record<Exclude<Group, 'all'>, string> = {
  progress: 'running',
  review: 'waiting',
  done: 'succeeded',
  failed: 'failed',
};

const nf = new Intl.NumberFormat('ko-KR');

function durationSec(ms: number): string {
  const s = Math.max(0, ms / 1000);
  return s < 60 ? `${s.toFixed(0)}초` : `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초`;
}

/** 수리 최대 횟수 (명세: 검증 실패 시 최대 3회) */
const MAX_REPAIRS = 3;

type Attempt = { no: number; spans: AgentSpan[]; result: 'pass' | 'fail' | 'running' | 'none' };

/** 단계 기록을 시도(계약 A6 attempts[].attempt) 단위로 나눈다 */
export function splitAttempts(spans: readonly AgentSpan[]): Attempt[] {
  const groups: AgentSpan[][] = [];
  let last: AgentSpan[] = [];
  groups.push(last);
  for (const s of spans) {
    const next = last.length > 0 && last[0]!.attempt !== s.attempt;
    if (next && last.length > 0) {
      last = [];
      groups.push(last);
    }
    last.push(s);
  }
  return groups
    .filter((g) => g.length > 0)
    .map((g, i) => {
      const result: Attempt['result'] = g.some((s) => s.status === 'running')
        ? 'running'
        : g.some((s) => s.status === 'error')
          ? 'fail'
          : g.some((s) => s.status === 'ok')
            ? 'pass'
            : 'none';
      return { no: i + 1, spans: g, result };
    });
}

const SPAN_LABEL = { ok: '완료', error: '실패', running: '진행 중', none: '판정 없음' } as const;

const RESULT_LABEL: Record<Attempt['result'], string> = {
  pass: '통과',
  fail: '실패',
  running: '진행 중',
  none: '판정 없음',
};

/** 작업 처리 기록(A7 목록 · A6 단계 기록 · A5 토큰·비용) */
export function AgentPanel() {
  const agent = useAgentJobs();
  const [group, setGroup] = useState<Group>('all');
  const { jobId } = useParams();
  const navigate = useNavigate();
  const jobs = agent.data ?? [];
  const effectiveOpen = jobId ?? null;

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <h2 className={bms.srOnly} tabIndex={-1}>
          Agent 기록
        </h2>
      </div>
      <p className={styles.policy}>
        작업을 선택하면 처리 단계와 실패 원인, 수리 결과를 확인할 수 있습니다.
      </p>

      {agent.isPending && agent.fetchStatus !== 'idle' && (
        <p className={bms.message}>작업 기록을 불러오는 중…</p>
      )}
      {agent.isError && (
        <div role="alert" className={bms.alert}>
          <p className={bms.message}>
            작업 기록을 불러오지 못했습니다: {describeApiError(agent.error)}
          </p>
          <button type="button" className={bms.button} onClick={() => void agent.refetch()}>
            다시 시도
          </button>
        </div>
      )}
      {agent.isSuccess && (
        <>
          {jobId && !jobs.some((j) => j.id === jobId) && (
            <section aria-label="선택한 작업 기록">
              <Link to="/agent">전체 작업 목록</Link>
              <h3>{jobId}</h3>
              <TraceView key={jobId} jobId={jobId} />
            </section>
          )}
          <div className={styles.filters} role="group" aria-label="상태 필터">
            {(Object.keys(GROUP_LABEL) as Group[]).map((g) => (
              <button
                key={g}
                type="button"
                aria-pressed={group === g}
                className={styles.chip}
                onClick={() => {
                  setGroup(g);
                  navigate('/agent');
                }}
              >
                {GROUP_LABEL[g]}
                <span className={styles.chipCount}>
                  {g === 'all' ? jobs.length : jobs.filter((j) => groupOf(j.status) === g).length}
                </span>
              </button>
            ))}
          </div>
          {(() => {
            const list = jobs.filter((j) => group === 'all' || groupOf(j.status) === group);
            if (list.length === 0)
              return <p className={styles.empty}>조건에 맞는 작업이 없습니다.</p>;
            return (
              <ul className={styles.runs}>
                {list.map((j) => (
                  <JobRow
                    key={j.id}
                    job={j}
                    open={effectiveOpen === j.id}
                    onToggle={() =>
                      navigate(
                        effectiveOpen === j.id ? '/agent' : '/agent/' + encodeURIComponent(j.id),
                      )
                    }
                  />
                ))}
              </ul>
            );
          })()}
        </>
      )}
    </div>
  );
}

function JobRow({ job, open, onToggle }: { job: AgentJob; open: boolean; onToggle: () => void }) {
  const tone = TONE[groupOf(job.status)];
  const tokens = job.tokens ? job.tokens.input + job.tokens.output : null;
  return (
    <li className={styles.run} data-status={tone}>
      <button type="button" className={styles.runHead} aria-expanded={open} onClick={onToggle}>
        <span className={styles.status} data-status={tone}>
          {JOB_STATUS_LABEL[job.status]}
        </span>
        <span className={styles.runMain}>
          <span className={styles.task}>{job.request}</span>
          <span className={styles.meta}>
            {job.id}
            {job.createdAt ? ` · ${timeFormat.format(new Date(job.createdAt))} 접수` : ''}
            {job.stage ? ` · 현재 단계 ${stageLabel(job.stage)}` : ''}
          </span>
          <span className={styles.meta}>
            토큰 {tokens === null ? '—' : nf.format(tokens)}
            {job.tokens &&
              ` (입력 ${nf.format(job.tokens.input)} · 출력 ${nf.format(job.tokens.output)})`}{' '}
            · 비용 {job.costUsd === null ? '미산정' : `$${job.costUsd.toFixed(4)}`}
          </span>
        </span>
        <span className={styles.chev} aria-hidden>
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && <TraceView jobId={job.id} />}
    </li>
  );
}

function TraceView({ jobId }: { jobId: string }) {
  const trace = useJobTrace(jobId);
  if (trace.isError)
    return (
      <p className={`${bms.message} ${styles.body}`}>
        단계 기록을 불러오지 못했습니다: {describeApiError(trace.error)}
      </p>
    );
  if (!trace.data)
    return <p className={`${bms.message} ${styles.body}`}>단계 기록을 불러오는 중…</p>;
  return <TraceBody trace={trace.data} />;
}

function TraceBody({ trace: t }: { trace: AgentTrace }) {
  const attempts = splitAttempts(t.spans);
  const repairs = t.spans.filter((s) => s.name === 'repair_profile').length;
  const [picked, setPicked] = useState<number | null>(null);
  const current = attempts.find((a) => a.no === picked) ?? attempts[attempts.length - 1];
  const failure = current
    ? [...current.spans].reverse().find((s) => s.status === 'error')
    : undefined;

  return (
    <div className={styles.body}>
      <div className={styles.related}>
        시도 {t.attempts}회{t.attempts > 1 ? ` (수리 ${t.attempts - 1}회)` : ''} · 단계{' '}
        {t.spans.length}개 ·{' '}
        {safeHttpUrl(t.traceUrl) ? (
          <a href={safeHttpUrl(t.traceUrl)!} target="_blank" rel="noreferrer">
            추적 링크
          </a>
        ) : (
          '추적 링크 없음'
        )}
      </div>
      <div className={styles.attemptBar}>
        <span className={styles.repairCount} data-max={repairs >= MAX_REPAIRS}>
          수리 {repairs}/{MAX_REPAIRS}
        </span>
        <div className={styles.attemptTabs} role="tablist" aria-label="시도 선택">
          {attempts.map((a) => (
            <button
              key={a.no}
              type="button"
              role="tab"
              aria-selected={current?.no === a.no}
              className={styles.attemptTab}
              data-result={a.result}
              onClick={() => setPicked(a.no)}
            >
              시도 {a.no} · {RESULT_LABEL[a.result]}
            </button>
          ))}
        </div>
      </div>
      {failure && (
        <div className={styles.failure} role="note">
          <strong>실패 원인 · {stageLabel(failure.name)}</strong>
          <span>{failure.detail ?? '서버가 실패 사유를 보내지 않았습니다.'}</span>
        </div>
      )}
      <ol className={styles.steps}>
        {(current?.spans ?? []).map((s, i) => (
          <li
            key={i}
            className={styles.step}
            data-kind={
              s.status === 'error'
                ? 'error'
                : s.name === 'finalize'
                  ? 'result'
                  : s.name === 'repair_profile'
                    ? 'approval'
                    : 'tool'
            }
          >
            <span className={styles.dot} aria-hidden />
            <div className={styles.stepBody}>
              <div className={styles.stepHead}>
                <span className={styles.kind} data-kind={s.status === 'error' ? 'error' : 'tool'}>
                  {SPAN_LABEL[s.status]}
                </span>
                <span className={styles.stepTitle}>{stageLabel(s.name)}</span>
              </div>
              <div className={styles.toolLine}>
                <code>{s.name}</code>
                <span>{durationSec(s.durationMs)}</span>
                {s.tokens > 0 && <span>토큰 {nf.format(s.tokens)}</span>}
              </div>
              {s.detail && <p className={styles.stepDetail}>{s.detail}</p>}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
