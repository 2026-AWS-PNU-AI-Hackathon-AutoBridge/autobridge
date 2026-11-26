import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/shared/api/client';
import { useCreateJob } from '@/shared/api/queries/useCreateJob';
import { useIdempotencyKey } from '@/shared/hooks/useIdempotencyKey';
import { bmsDeviceHref } from '@/shared/lib/devicePlacement';
import { isApprovedJob, isFailedJob } from '@/shared/lib/jobSteps';
import { Button, ErrorBox } from '@/shared/ui';
import type { Job, JobCreate } from '@/types/api';

const COUNTDOWN_S = 3;

/** 검토 대기가 되면 3초 뒤 검토 화면으로 간다(멈출 수 있다). 작업이 바뀌면 처음부터 다시 센다 */
function useReviewCountdown(job: Job) {
  const navigate = useNavigate();
  const ready = job.type === 'integration' && job.status === 'review';
  const [auto, setAuto] = useState(true);
  const [count, setCount] = useState(COUNTDOWN_S);
  const [countFor, setCountFor] = useState(job.jobId);
  if (countFor !== job.jobId) {
    setCountFor(job.jobId);
    setCount(COUNTDOWN_S);
    setAuto(true);
  }
  useEffect(() => {
    if (!ready || !auto) return;
    const timer = setInterval(() => setCount((n) => n - 1), 1000);
    return () => clearInterval(timer);
  }, [ready, auto]);
  useEffect(() => {
    if (count <= 0 && auto && ready) navigate('/jobs/' + job.jobId + '/review');
  }, [count, auto, navigate, job.jobId, ready]);
  return { auto, count, stop: () => setAuto(false) };
}

/** 실패한 작업을 같은 입력으로 다시 실행(A4). 같은 의도는 같은 멱등 키로 보낸다 */
function useRetryJob() {
  const navigate = useNavigate();
  const query = useQueryClient();
  const key = useIdempotencyKey();
  const retry = useCreateJob();
  async function run(input: JobCreate) {
    try {
      const result = await retry.mutateAsync({ body: input, key: key.get() });
      key.reset();
      query.setQueryData(queryKeys.submittedInput(result.jobId), input);
      navigate('/jobs/' + result.jobId);
    } catch {
      // 오류는 막대 위 ErrorBox가 보인다
    }
  }
  return { run, pending: retry.isPending, error: retry.error };
}

/** 아래 "다음 할 일" 막대: 검토로 가기(자동 이동) · BMS로 가기 · 다시 실행 */
export function NextAction({
  job,
  previousInput,
}: {
  job: Job;
  previousInput: JobCreate | undefined;
}) {
  const countdown = useReviewCountdown(job);
  const retry = useRetryJob();
  const failed = isFailedJob(job.status);
  return (
    <>
      <ErrorBox error={retry.error} />
      <section className="ab-bottom" id="job-next-action">
        <div>
          <strong>
            {job.status === 'review'
              ? '검토할 준비가 됐어요'
              : failed
                ? '사람 확인이 필요합니다'
                : job.status === 'approved'
                  ? '승인 완료'
                  : '처리 상태를 확인하고 있어요'}
          </strong>
          <p>
            {job.status === 'review' && countdown.auto
              ? `${Math.max(0, countdown.count)}초 후 검토 화면으로 이동합니다.`
              : '작업 주소를 다시 열어도 이어서 확인합니다.'}
          </p>
        </div>
        <div className="ab-actions">
          {job.status === 'review' && (
            <>
              <Button onClick={countdown.stop}>자동 이동 중지</Button>
              <Link className="ab-button primary" to={'/jobs/' + job.jobId + '/review'}>
                검토 화면으로 →
              </Link>
            </>
          )}
          {isApprovedJob(job.status) && (
            <Link
              className="ab-button primary"
              to={bmsDeviceHref(job.device?.deviceId, job.device?.floor)}
            >
              BMS로 →
            </Link>
          )}
          {failed &&
            (previousInput ? (
              <Button
                primary
                disabled={retry.pending}
                onClick={() => void retry.run(previousInput)}
              >
                같은 입력으로 다시 실행
              </Button>
            ) : (
              <Link className="ab-button" to="/request">
                요청을 다시 확인하고 실행
              </Link>
            ))}
        </div>
      </section>
    </>
  );
}
