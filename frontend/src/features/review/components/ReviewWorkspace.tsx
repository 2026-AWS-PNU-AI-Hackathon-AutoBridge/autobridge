import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router';
import { queryKeys } from '@/shared/api/client';
import { useRole } from '@/shared/api/queries';
import { useIdempotencyKey } from '@/shared/hooks/useIdempotencyKey';
import { writeDevicePlacement } from '@/shared/lib/devicePlacement';
import { isApprovedJob } from '@/shared/lib/jobSteps';
import { ErrorBox, StatusBadge, Toast } from '@/shared/ui';
import type { Job, JobCreate, Schema } from '@/types/api';
import { useArtifacts } from '../api/useArtifacts';
import { useDownloads } from '../api/useDownloads';
import { reviewBody, useApproveJob, useReviewPoint } from '../api/useReviewMutations';
import { SITE_CHECKS, selectedPoint, siteChecksOf, tabIndex } from '../lib/points';
import { ArtifactPreviewTab } from '../tabs/ArtifactPreviewTab';
import { MappingTab } from '../tabs/MappingTab';
import { SiteChecksTab } from '../tabs/SiteChecksTab';
import { SpecTab } from '../tabs/SpecTab';
import { ApprovalBar, connectionSummary } from './ApprovalBar';
import { PointDetail } from './PointDetail';
import { ReviewTabs } from './ReviewTabs';

/** 주소(?tab · ?point · ?filter · ?file)로 화면 상태를 정한다. 새로고침 · 링크 공유에도 같은 화면이 열린다 */
function useReviewParams() {
  const [params, setParams] = useSearchParams();
  function change(value: Record<string, string>) {
    setParams((p) => {
      Object.entries(value).forEach(([k, v]) => p.set(k, v));
      return p;
    });
  }
  return {
    tab: tabIndex(params.get('tab')),
    filter: params.get('filter') ?? 'all',
    point: params.get('point'),
    file: params.get('file'),
    change,
  };
}

/**
 * 검토 대기 · 승인된 연동 작업 하나의 검토 화면: 탭 4개(매핑 표 · 산출물 · 설정서 · 현장 확인), 포인트 검토(B2),
 * 최종 승인(B3) → 위치 지정 화면으로.
 */
export function ReviewWorkspace({ job }: { job: Job }) {
  const jobId = job.jobId;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const params = useReviewParams();
  const { isAdmin } = useRole();
  const approved = isApprovedJob(job.status);
  const readonly = job.status !== 'review' || approved;
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState('');
  const [checks, setChecks] = useState<string[]>([]);
  const approvalError = useRef<HTMLDivElement>(null);
  const key = useIdempotencyKey();
  const point = selectedPoint(job, params.point);
  const manifest = useArtifacts(jobId, approved && job.type === 'integration');
  const review = useReviewPoint(jobId);
  const approval = useApproveJob(jobId);
  const download = useDownloads(jobId);
  // 다른 항목을 고르면 편집을 닫는다(확인 · 메모는 PointDetail이 key로 비운다)
  const [shownPoint, setShownPoint] = useState(point?.pointId);
  if (shownPoint !== point?.pointId) {
    setShownPoint(point?.pointId);
    setEditing(false);
  }

  async function save(changes: Schema<'ReviewChanges'> | null, note: string) {
    if (!point) return;
    await review.mutateAsync(reviewBody(point.pointId, changes, note));
    setEditing(false);
    setSaved(changes ? '수정 저장 · 사람 수정으로 기록했어요.' : '항목 검토를 저장했어요.');
  }

  async function approve() {
    const result = await approval.mutateAsync({
      body: { siteChecks: SITE_CHECKS.map((c) => ({ ...c, checked: checks.includes(c.id) })) },
      key: key.get(),
    });
    key.reset();
    writeDevicePlacement({
      jobId,
      deviceId: result.deviceId,
      deviceName: job.device?.name ?? '연동 설비',
      floor: job.device?.floor ?? '',
      pointLabels: job.points?.map((item) => item.labelKo) ?? [],
      x: null,
      y: null,
    });
    navigate(`/jobs/${jobId}/complete`);
  }

  const tabs = [
    <MappingTab
      key="mapping"
      points={job.points ?? []}
      reviewLeft={job.reviewLeft}
      selectedId={point?.pointId}
      filter={params.filter}
      search={search}
      onSelect={(id) => params.change({ point: id })}
      onFilter={(filter) => params.change({ filter })}
      onSearch={setSearch}
      detail={
        <PointDetail
          key={point?.pointId}
          jobId={jobId}
          point={point}
          readonly={readonly}
          editing={editing}
          saving={review.isPending}
          onEditingChange={setEditing}
          onSave={save}
        />
      }
    />,
    <ArtifactPreviewTab
      key="artifacts"
      jobId={jobId}
      approved={approved}
      manifest={manifest}
      fileName={params.file}
      onPickFile={(file) => params.change({ file })}
      downloading={download.isPending}
      onDownload={(name) => download.mutate(name)}
    />,
    <SpecTab
      key="spec"
      job={job}
      approved={approved}
      downloading={download.isPending}
      onDownloadPdf={() => {
        const a = manifest.data?.items.find((x) => x.kind === 'integration_spec_pdf');
        if (a) download.mutate(a.fileName);
      }}
    />,
    <SiteChecksTab
      key="checks"
      checks={siteChecksOf(job, checks)}
      saved={!!job.siteChecks}
      readonly={readonly}
      onToggle={(id, on) => setChecks(on ? [...checks, id] : checks.filter((x) => x !== id))}
    />,
  ];

  return (
    <>
      <div className="ab-context">
        <b>{job.device?.name}</b>
        <span>
          {job.doc?.fileName} · {job.device?.floor}
        </span>
        <StatusBadge status={job.status}>
          {approved ? '승인 완료 · 읽기 전용' : job.status}
        </StatusBadge>
        {job.fromCache && <StatusBadge>저장된 결과</StatusBadge>}
      </div>
      <ErrorBox error={review.error || download.error} />
      <ReviewTabs tab={params.tab} onTab={(tab) => params.change({ tab: String(tab) })}>
        {tabs[params.tab]}
      </ReviewTabs>
      <ErrorBox error={approval.error} ref={approvalError} />
      <ApprovalBar
        job={job}
        approved={approved}
        isAdmin={isAdmin}
        blocked={readonly || job.reviewLeft !== 0 || approval.isPending || editing}
        downloading={download.isPending}
        onDownloadZip={() => download.mutate(undefined)}
        onApprove={approve}
        errorRef={approvalError}
        connection={connectionSummary(
          queryClient.getQueryData<JobCreate>(queryKeys.submittedInput(jobId)),
        )}
      />
      <Toast message={download.isSuccess ? '다운로드를 요청했어요.' : saved} />
    </>
  );
}
