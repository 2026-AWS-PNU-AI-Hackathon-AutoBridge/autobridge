import type { ReactNode } from 'react';
import { Button, Empty, ScrollRegion, StatusBadge } from '@/shared/ui';
import type { Point } from '@/types/api';
import { FILTERS, kindLabel, reviewBadge, visiblePoints } from '../lib/points';

/** 포인트 매핑 표(필터 · 검색 · 행 선택). 오른쪽 상세(detail)는 부모가 넘긴다 */
export function MappingTab({
  points,
  reviewLeft,
  selectedId,
  filter,
  search,
  onSelect,
  onFilter,
  onSearch,
  detail,
}: {
  points: readonly Point[];
  reviewLeft: number;
  selectedId: string | undefined;
  filter: string;
  search: string;
  onSelect: (pointId: string) => void;
  onFilter: (filter: string) => void;
  onSearch: (search: string) => void;
  detail: ReactNode;
}) {
  const visible = visiblePoints(points, filter, search);
  return (
    <div className="ab-reviewgrid">
      <section className="ab-card ab-mapping">
        <div className="ab-cardhead">
          <h2>포인트 매핑 검토</h2>
          <StatusBadge status={reviewLeft ? 'review' : 'ok'}>확인 필요 {reviewLeft}건</StatusBadge>
        </div>
        <div className="ab-toolbar">
          <select aria-label="매핑 필터" value={filter} onChange={(e) => onFilter(e.target.value)}>
            {FILTERS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <input
            aria-label="이름 또는 번호 검색"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder="이름·번호 검색"
          />
        </div>
        {/* 넘치면 이름 붙은 스크롤 영역이 되어 키보드로 넘겨 볼 수 있다 */}
        <ScrollRegion label="포인트 매핑 표">
          <table className="ab-table ab-point-table">
            <thead>
              <tr>
                {['포인트 / 구분', '번호 → 주소', '단위 / 계산식', '검토 상태'].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((p) => (
                <PointRow
                  key={p.pointId}
                  point={p}
                  selected={selectedId === p.pointId}
                  onSelect={onSelect}
                />
              ))}
            </tbody>
          </table>
          {!points.length ? (
            <Empty>이 작업에는 검토할 포인트가 없습니다.</Empty>
          ) : (
            !visible.length && (
              <Empty>
                <Button
                  onClick={() => {
                    onFilter('all');
                    onSearch('');
                  }}
                >
                  검색 초기화
                </Button>
              </Empty>
            )
          )}
        </ScrollRegion>
        <p className="ab-muted">행 어디를 눌러도 근거가 열립니다.</p>
      </section>
      {detail}
    </div>
  );
}

function PointRow({
  point: p,
  selected,
  onSelect,
}: {
  point: Point;
  selected: boolean;
  onSelect: (pointId: string) => void;
}) {
  const badge = reviewBadge(p);
  return (
    <tr className={selected ? 'selected' : ''} onClick={() => onSelect(p.pointId)}>
      <td data-label="포인트 / 구분">
        <button aria-pressed={selected} onClick={() => onSelect(p.pointId)}>
          <b>{p.labelKo}</b>
          <small>
            {p.pointId} · {kindLabel(p.kind)}
          </small>
        </button>
      </td>
      <td data-label="번호 → 주소">
        {p.source.register} → {p.source.address}
        <small>
          {p.source.type} · {p.source.wordOrder}
        </small>
      </td>
      <td data-label="단위 / 계산식">
        {p.unit ?? '—'}
        <small className="ab-formula">{p.transform.expr}</small>
      </td>
      <td data-label="검토 상태">
        <StatusBadge status={badge.status}>{badge.label}</StatusBadge>
      </td>
    </tr>
  );
}
