import { Link } from 'react-router';
import { Button, Notice } from '@/shared/ui';
import type { Job } from '@/types/api';
import { STAGES, currentStage, stageOf } from '../lib/progress';

/** 처리 단계 6개(완료 · 진행 · 대기). 단계를 누르면 그 단계의 실행 기록만 본다 */
export function JobStages({
  job,
  filter,
  onFilter,
}: {
  job: Job;
  filter: string;
  onFilter: (filter: string) => void;
}) {
  const current = currentStage(job);
  return (
    <section className="ab-card">
      <h2>처리 단계</h2>
      <div className="ab-stages">
        {STAGES.map(([s, label], i) => (
          <button
            key={s}
            aria-pressed={filter === s}
            className={i < current ? 'done' : i === current ? 'running' : ''}
            onClick={() => onFilter(filter === s ? 'all' : s)}
          >
            <span>{i < current ? '✓' : i + 1}</span>
            <b>{label}</b>
            <small>{i < current ? '완료' : i === current ? '진행' : '대기'}</small>
          </button>
        ))}
      </div>
      {job.repair.attempt > 0 && (
        <Notice>
          수리 Agent {job.repair.attempt}/{job.repair.max} · {job.repair.state}{' '}
          <Link to={'/agent/' + job.jobId}>자세히 →</Link>
        </Notice>
      )}
      {job.conflicts.map((c) => (
        <Notice key={c.text}>
          문서 모순: {c.text} · p.{c.pages.join(', ')}
        </Notice>
      ))}
    </section>
  );
}

/** 실행 기록. 실행 ID(ARN)는 계정 번호가 들어 있고 콘솔은 운영자만 쓰므로 관리자에게만 보인다 */
export function JobLogs({
  job,
  filter,
  onShowAll,
  admin,
  consoleHref,
}: {
  job: Job;
  filter: string;
  onShowAll: () => void;
  admin: boolean;
  consoleHref: (arn: string) => string;
}) {
  return (
    <section className="ab-card">
      <h2>실행 기록</h2>
      <Button onClick={onShowAll}>전체 보기</Button>
      <div className="ab-logs">
        {job.logs
          .filter((l) => filter === 'all' || stageOf(l.step) === filter)
          .map((l, i) => (
            <p key={i}>
              <span>{new Date(l.ts).toLocaleTimeString('ko-KR')}</span>
              <b>{l.step}</b>
              <span>{l.message}</span>
            </p>
          ))}
      </div>
      {admin && job.executionId && (
        <p>
          실행 ID <code>{job.executionId}</code>
          <a href={consoleHref(job.executionId)} target="_blank" rel="noreferrer">
            AWS 콘솔에서 보기 ↗
          </a>
        </p>
      )}
    </section>
  );
}
