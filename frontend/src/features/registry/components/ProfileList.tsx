import { useState } from 'react';
import { Link } from 'react-router';
import { Empty, ErrorBox, Loading } from '@/shared/ui';
import { useRegistryList } from '../api/useRegistry';

/** 프로파일 목록(F1)과 제조사 · 모델 검색 */
export function ProfileList() {
  const list = useRegistryList();
  const [search, setSearch] = useState('');
  const items = list.data?.items ?? [];
  const shown = items.filter((p) =>
    `${p.vendor} ${p.model}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <section className="ab-card ab-registry-list">
      <h2>프로파일 목록</h2>
      <input
        aria-label="프로파일 검색"
        placeholder="제조사 또는 모델 검색"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <ErrorBox error={list.error} retry={() => list.refetch()} />
      {list.isPending ? (
        <Loading />
      ) : !items.length ? (
        <Empty>새 매뉴얼을 연동하면 등록됩니다.</Empty>
      ) : (
        <div className="ab-joblist">
          {shown.map((p) => (
            <Link key={p.profileId} to={'/registry/' + p.profileId}>
              <b>
                {p.vendor} · {p.model}
              </b>
              <span>
                {[p.docVersion, `v${p.latestVersion}`, `${p.devicesCount}대`]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </Link>
          ))}
        </div>
      )}
      {!!items.length && !shown.length && <Empty>검색어를 바꾸어 주세요.</Empty>}
    </section>
  );
}
