import { useState } from 'react';
import { Link } from 'react-router';
import { isReviewableIntegration } from '@/shared/lib/integrationJobs';
import { Notice, StatusBadge } from '@/shared/ui';
import IntegrationEmptyState from '@/shared/ui/IntegrationEmptyState';
import type { JobList as JobListData } from '@/types/api';
import { GROUPS, inGroup, jobMeta, type Group } from '../lib/progress';

/** /jobs: 연동 작업 목록(상태 묶음 · 검색). 검토 대기 작업은 바로 검토 화면으로 잇는다 */
export function JobList({ items }: { items: JobListData['items'] }) {
  const jobs = items.filter((item) => item.type === 'integration');
  const [group, setGroup] = useState<Group>('all');
  const [search, setSearch] = useState('');
  if (!jobs.length) return <IntegrationEmptyState stage="progress" next="request" />;
  const visible = jobs.filter(
    (item) =>
      inGroup(item, group) &&
      `${item.deviceName ?? ''} ${item.jobId}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <>
      <div className="ab-listtools">
        <div className="ab-tabs" role="group" aria-label="작업 상태">
          {GROUPS.map(([value, label]) => (
            <button key={value} aria-pressed={group === value} onClick={() => setGroup(value)}>
              {label} {jobs.filter((item) => inGroup(item, value)).length}
            </button>
          ))}
        </div>
        <input
          aria-label="작업 검색"
          placeholder="설비 이름 또는 작업 번호 검색"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div className="ab-joblist">
        {visible.map((j) => (
          <Link
            key={j.jobId}
            to={'/jobs/' + j.jobId + (isReviewableIntegration(j) ? '/review' : '')}
          >
            <b>{j.deviceName ?? '연동 설비'}</b>
            <span>{jobMeta(j)}</span>
            <StatusBadge status={j.status}>{j.status}</StatusBadge>
          </Link>
        ))}
      </div>
      {!visible.length && (
        <Notice>조건에 맞는 작업이 없습니다. 다른 상태나 검색어를 선택해 주세요.</Notice>
      )}
    </>
  );
}
