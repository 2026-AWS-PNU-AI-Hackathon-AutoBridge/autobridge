import { useState } from 'react';
import { DataTable, ErrorBox, Loading, Notice } from '@/shared/ui';
import { useProfile } from '../api/useRegistry';
import { pickVersion, versionSummary } from '../registryVersion';

/** 프로파일 상세(F2): 버전 기록, 고른 판의 포인트 목록, Agent가 기억하는 선호 */
export function ProfileDetail({ profileId }: { profileId: string }) {
  const detail = useProfile(profileId);
  const [version, setVersion] = useState(1);
  // F2가 주는 버전 메타(만든 날 · 작성자 · 이유 · 포인트 수). 고른 버전이 없으면 가장 최근 버전
  const picked = detail.data ? pickVersion(detail.data.versions, version) : null;
  // 고른 판의 포인트 목록: F2 ?version= (selectedVersion · points)
  const versionDetail = useProfile(profileId, { byVersion: true, version: picked?.version });
  const versionPoints = versionDetail.data?.points ?? null;

  return (
    <section className="ab-card">
      <ErrorBox error={detail.error} retry={() => detail.refetch()} />
      {detail.isPending ? (
        <Loading />
      ) : (
        detail.data && (
          <>
            <h2>{detail.data.model} · 버전 기록</h2>
            <DataTable
              label="버전 기록"
              headers={['버전', '작성자', '시각', '이유', '포인트']}
              rows={detail.data.versions.map((v) => [
                v.version,
                v.createdBy,
                new Date(v.createdAt).toLocaleString('ko-KR'),
                v.reason === 'approved' ? '승인 완료' : v.reason,
                v.pointsCount,
              ])}
            />
            <label>
              확인할 버전
              <select
                value={picked?.version ?? ''}
                onChange={(e) => setVersion(Number(e.target.value))}
              >
                {detail.data.versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    v{v.version}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {picked ? `${versionSummary(picked)}. ` : '버전 기록이 없습니다. '}
              버전 간 내용 비교는 아직 지원하지 않습니다.
            </p>
            <ErrorBox error={versionDetail.error} retry={() => versionDetail.refetch()} />
            {picked && versionDetail.isPending ? (
              <Loading />
            ) : versionPoints ? (
              <>
                <h3>v{versionDetail.data?.selectedVersion ?? picked?.version} 포인트 목록</h3>
                <DataTable
                  label={`v${versionDetail.data?.selectedVersion ?? picked?.version} 포인트 목록`}
                  headers={['포인트', '이름', '단위', '읽기', '주소', '근거']}
                  rows={versionPoints.map((p) => [
                    p.pointId,
                    p.labelKo,
                    p.unit ?? '—',
                    `FC${p.source.fc} · ${p.source.type}`,
                    p.source.register ?? p.source.address,
                    `p.${p.evidence.page}${p.evidence.row === null ? '' : ` ${p.evidence.row}행`}`,
                  ])}
                />
              </>
            ) : (
              picked &&
              versionDetail.isSuccess && (
                <Notice>서버가 이 판의 포인트 목록을 주지 않았습니다.</Notice>
              )
            )}
            <h3>Agent가 기억하는 선호</h3>
            {detail.data.memory.map((m) => (
              <p key={m.key}>
                {m.key}: {m.value}
              </p>
            ))}
            <Notice>저장된 선호 정보는 현재 조회만 가능합니다.</Notice>
          </>
        )
      )}
    </section>
  );
}
