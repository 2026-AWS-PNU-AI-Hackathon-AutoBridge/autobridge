import { Link } from 'react-router';
import { useJobs } from '@/shared/api/queries';
import { isJobStatus, type JobStatus } from '@/shared/lib/status';
import type { JobList } from '@/types/api';
import styles from './IntegrationRequestCard.module.css';

type JobSummary = JobList['items'][number];

/** 작업 상태 → 화면 글자. 색만으로 구분하지 않도록 항상 글자를 함께 쓴다. */
const STATUS_LABEL: Record<JobStatus, string> = {
  queued: '대기',
  running: '분석 중',
  repairing: '자동 수정 중',
  review: '검토 대기',
  approved: '승인됨',
  done: '완료',
  failed: '실패',
  needs_human: '확인 필요',
};

const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function linkOf(job: JobSummary) {
  return job.status === 'review' ? `/jobs/${job.jobId}/review` : `/jobs/${job.jobId}`;
}

/**
 * 홈의 연동 요청 카드. 모양은 홈 카드, 데이터는 작업 목록(GET /jobs) 조회를 쓴다.
 * 서버의 작업 목록(A7) 결과를 그대로 보여 준다.
 */
export default function IntegrationRequestCard() {
  const jobs = useJobs();
  const recent = (jobs.data?.items ?? [])
    .filter((j) => j.type === 'integration')
    .slice()
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 3);
  return (
    <section className={styles.card} aria-labelledby="home-integration-title">
      <div className={styles.head}>
        <h3 id="home-integration-title" className={styles.title}>
          설비 연동 요청
        </h3>
      </div>
      <p className={styles.desc}>
        전력미터 매뉴얼을 올려 BMS 연동 어댑터를 요청합니다. 입력과 업로드는 연동 요청 화면에서
        합니다.
      </p>
      <Link to="/request" className={styles.primary}>
        <span aria-hidden>+</span> 새 연동 요청
      </Link>

      <h4 className={styles.subTitle}>최근 요청</h4>
      {jobs.isPending ? (
        <p className={styles.desc}>불러오는 중…</p>
      ) : jobs.error ? (
        <p className={styles.desc} role="alert">
          작업 목록을 불러오지 못했습니다.
        </p>
      ) : recent.length === 0 ? (
        <p className={styles.desc}>아직 연동 요청이 없습니다.</p>
      ) : (
        <ul className={styles.list}>
          {recent.map((j) => (
            <li key={j.jobId}>
              <Link to={linkOf(j)} className={styles.item}>
                <span className={styles.itemMain}>
                  <span className={styles.itemName}>{j.deviceName ?? '연동 설비'}</span>
                  <span className={styles.itemSub}>
                    {j.progress.done}/{j.progress.total}단계 ·{' '}
                    {dateFormat.format(new Date(j.updatedAt))}
                  </span>
                </span>
                <span className={styles.status} data-status={j.status}>
                  {isJobStatus(j.status) ? STATUS_LABEL[j.status] : j.status}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link to="/jobs" className={styles.more}>
        처리 진행에서 모두 보기 →
      </Link>
    </section>
  );
}
