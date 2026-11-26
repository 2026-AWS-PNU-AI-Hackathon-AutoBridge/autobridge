import { useParams } from 'react-router';
import { useJob, useJobs } from '@/shared/api/queries';
import { useStickyError } from '@/shared/hooks/useStickyError';
import { ErrorBox, Loading, Shell } from '@/shared/ui';
import IntegrationEmptyState from '@/shared/ui/IntegrationEmptyState';
import { JobList } from './components/JobList';
import { JobProgress } from './components/JobProgress';

const TITLE = '처리 진행';

/**
 * /jobs: 작업 목록(A7, 5초마다). 목록을 못 받으면 성공할 때까지 같은 오류 상자를 그대로 둔다 — 자동 재시도마다
 * 로딩과 오류 경고가 번갈아 생겨 화면 낭독기가 같은 경고를 되풀이해 읽지 않게 한다.
 */
function JobsOverview() {
  const jobs = useJobs();
  const error = useStickyError(jobs.error, jobs.isSuccess);
  if (error) return <ErrorBox error={error} retry={() => jobs.refetch()} />;
  if (!jobs.data) return <Loading />;
  return <JobList items={jobs.data.items} />;
}

/** /jobs/:jobId: 작업 하나의 진행 */
function JobDetail({ jobId }: { jobId: string }) {
  const job = useJob(jobId);
  const error = useStickyError(job.error, job.isSuccess);
  if (error) return <ErrorBox error={error} retry={() => job.refetch()} />;
  if (!job.data) return <Loading />;
  if (job.data.type !== 'integration') return <IntegrationEmptyState stage="progress" />;
  return <JobProgress key={jobId} job={job.data} />;
}

/** 처리 진행 화면(A5 · A7). 처리가 끝나 검토 대기가 되면 검토 화면으로 이어진다 */
export default function ProgressPage() {
  const { jobId = '' } = useParams();
  return (
    <Shell title={TITLE}>
      {jobId ? <JobDetail key={jobId} jobId={jobId} /> : <JobsOverview />}
    </Shell>
  );
}
