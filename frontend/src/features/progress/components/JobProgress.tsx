import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/shared/api/client';
import { useRole } from '@/shared/api/queries';
import { isTerminal, jobErrorTitle } from '@/shared/lib/jobStatus';
import { isFailedJob } from '@/shared/lib/jobSteps';
import { ErrorBox, Notice, StatusBadge } from '@/shared/ui';
import type { Job, JobCreate } from '@/types/api';
import { consoleUrl } from '../lib/progress';
import { JobLogs, JobStages } from './JobStages';
import { NextAction } from './NextAction';

/** 한 작업이 600초를 넘기면 시간 초과로 알린다 */
const TIMEOUT_S = 600;

/** 실패 · 확인 필요 요약(맨 위). 원인 한 줄과 다음 조치로 가는 링크 */
function FailureSummary({ job }: { job: Job }) {
  return (
    <section className="ab-failure-summary" aria-label="작업 확인 필요">
      <div>
        <strong>
          {job.status === 'failed' ? '작업에 실패했습니다' : '작업 확인이 필요합니다'}
        </strong>
        <p>
          {jobErrorTitle(job.error) ??
            job.conflicts[0]?.text ??
            '실행 기록을 확인하고 요청을 다시 점검해 주세요.'}
        </p>
      </div>
      <a className="ab-button primary" href="#job-next-action">
        다음 조치 확인
      </a>
    </section>
  );
}

function Metrics({ job }: { job: Job }) {
  return (
    <div className="ab-metrics">
      {[
        ['진행', `${job.progress.done}/${job.progress.total}`],
        ['경과 시간', job.elapsedS.toFixed(1) + '초'],
        ['사용 토큰', (job.tokens.input + job.tokens.output).toLocaleString()],
        ['비용', `$${job.costUsd.toFixed(4)}`],
      ].map(([k, v]) => (
        <div key={k}>
          <span>{k}</span>
          <strong>{v}</strong>
        </div>
      ))}
    </div>
  );
}

/** /jobs/:jobId: 연동 작업 하나의 진행(A5, 2초마다 — 끝난 상태가 되면 멈춘다) */
export function JobProgress({ job }: { job: Job }) {
  const query = useQueryClient();
  const { isAdmin } = useRole();
  const [filter, setFilter] = useState('all');
  const previousInput = query.getQueryData<JobCreate>(queryKeys.submittedInput(job.jobId));
  const errorTitle = jobErrorTitle(job.error);
  return (
    <>
      <div className="ab-context">
        <b>{job.device?.name ?? job.type}</b>
        <span>
          {job.doc?.fileName ?? '문서 없음'} · {job.source}
        </span>
        <StatusBadge status={job.status}>{job.status}</StatusBadge>
        <span>{job.fromCache ? '저장된 결과' : '새로 실행'}</span>
      </div>
      {isFailedJob(job.status) && <FailureSummary job={job} />}
      <Metrics job={job} />
      <div className="ab-progressgrid">
        <JobStages job={job} filter={filter} onFilter={setFilter} />
        <JobLogs
          job={job}
          filter={filter}
          onShowAll={() => setFilter('all')}
          admin={isAdmin}
          consoleHref={consoleUrl}
        />
      </div>
      {job.elapsedS > TIMEOUT_S && !isTerminal(job.status) && (
        <Notice>시간 초과 · 600초를 넘겼습니다. 다시 조회하거나 담당자에게 확인해 주세요.</Notice>
      )}
      <ErrorBox error={errorTitle ? Error(errorTitle) : null} />
      <NextAction job={job} previousInput={previousInput} />
    </>
  );
}
