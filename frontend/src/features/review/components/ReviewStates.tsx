import { Link } from 'react-router';
import { jobErrorTitle } from '@/shared/lib/jobStatus';
import { stepLabel } from '@/shared/lib/jobSteps';
import { Notice, StatusBadge } from '@/shared/ui';
import IntegrationEmptyState from '@/shared/ui/IntegrationEmptyState';
import type { Job, JobList } from '@/types/api';

/** /review(작업을 고르지 않음): 검토 대기 작업 목록, 없으면 다음 할 일 안내 */
export function ReviewJobList({
  reviewJobs,
  hasActive,
}: {
  reviewJobs: JobList['items'];
  hasActive: boolean;
}) {
  if (!reviewJobs.length)
    return <IntegrationEmptyState stage="review" next={hasActive ? 'progress' : 'request'} />;
  return (
    <>
      <Notice>검토 대기 중인 연동 요청만 표시합니다. 확인할 설비를 선택해 주세요.</Notice>
      <div className="ab-joblist">
        {reviewJobs.map((j) => (
          <Link key={j.jobId} to={'/jobs/' + j.jobId + '/review'}>
            <b>{j.deviceName ?? '연동 설비'}</b>
            <StatusBadge status={j.status}>{j.status}</StatusBadge>
          </Link>
        ))}
      </div>
    </>
  );
}

/**
 * 실패했거나(failed) 사람 확인이 필요한(needs_human) 작업은 검토 · 승인할 수 없다. 어느 단계에서 멈췄는지와
 * 원인을 볼 수 있는 처리 진행 화면으로 가는 길을 보인다(빈 매핑 표나 승인 막대는 그리지 않는다).
 */
export function FailedJobNotice({ job }: { job: Job }) {
  const step = stepLabel(job.step);
  const where = step ? `${step} 단계에서 ` : '';
  const title =
    job.status === 'failed'
      ? `이 작업은 ${where}실패했습니다`
      : `이 작업은 ${where}멈춰 사람 확인이 필요합니다`;
  return (
    <section className="ab-card" aria-labelledby="review-failed-title">
      <p className="ab-kicker">INTEGRATION WORKFLOW</p>
      <h2 id="review-failed-title">{title}</h2>
      <Notice>
        {jobErrorTitle(job.error) ?? job.error?.message ?? '실패한 작업은 승인할 수 없습니다.'} 처리
        진행에서 원인을 보고 다시 시도해 주세요.
      </Notice>
      <div className="ab-actions">
        <Link className="ab-button primary" to={'/jobs/' + job.jobId}>
          처리 진행에서 원인 보기 →
        </Link>
        <Link className="ab-button" to="/request">
          새 연동 요청
        </Link>
      </div>
    </section>
  );
}
