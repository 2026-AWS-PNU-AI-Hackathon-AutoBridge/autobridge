import { Navigate, useParams } from 'react-router';
import { useJob, useJobs } from '@/shared/api/queries';
import { isProcessingIntegration, isReviewableIntegration } from '@/shared/lib/integrationJobs';
import { useStickyError } from '@/shared/hooks/useStickyError';
import { isFailedJob } from '@/shared/lib/jobSteps';
import { ErrorBox, Loading, Shell } from '@/shared/ui';
import IntegrationEmptyState from '@/shared/ui/IntegrationEmptyState';
import { FailedJobNotice, ReviewJobList } from './components/ReviewStates';
import { ReviewWorkspace } from './components/ReviewWorkspace';

const TITLE = '검토 · 승인';

/** /review: 검토 대기 작업이 하나면 바로 열고, 여럿이면 고르게 한다 */
function ReviewPicker() {
  const jobs = useJobs();
  const error = useStickyError(jobs.error, jobs.isSuccess);
  if (error) return <ErrorBox error={error} retry={() => jobs.refetch()} />;
  if (!jobs.data) return <Loading />;
  const items = jobs.data.items;
  const reviewJobs = items.filter(isReviewableIntegration);
  if (reviewJobs.length === 1)
    return <Navigate replace to={'/jobs/' + reviewJobs[0]!.jobId + '/review'} />;
  return <ReviewJobList reviewJobs={reviewJobs} hasActive={items.some(isProcessingIntegration)} />;
}

/** /jobs/:jobId/review: 작업 상태에 맞는 화면 — 처리 중 · 실패 · 검토(승인 뒤 읽기 전용) */
function ReviewJob({ jobId }: { jobId: string }) {
  const q = useJob(jobId, true);
  const error = useStickyError(q.error, q.isSuccess);
  if (error) return <ErrorBox error={error} retry={() => q.refetch()} />;
  if (!q.data) return <Loading />;
  const job = q.data;
  if (job.type !== 'integration') return <IntegrationEmptyState stage="review" />;
  if (isProcessingIntegration(job)) return <IntegrationEmptyState stage="review" next="progress" />;
  if (isFailedJob(job.status)) return <FailedJobNotice job={job} />;
  return <ReviewWorkspace key={job.jobId} job={job} />;
}

/** 검토 · 승인 화면(B1 근거 · B2 검토 · B3 승인 · B4 산출물) */
export default function ReviewPage() {
  const { jobId = '' } = useParams();
  return (
    <Shell title={TITLE}>
      {jobId ? <ReviewJob key={jobId} jobId={jobId} /> : <ReviewPicker />}
    </Shell>
  );
}
