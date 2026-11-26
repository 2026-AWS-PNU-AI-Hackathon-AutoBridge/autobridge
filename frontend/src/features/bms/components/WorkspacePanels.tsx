import { useId, useState } from 'react';
import { Link } from 'react-router';
import type { DeviceSummary } from '../types';
import { STATUS_LABEL } from './status';
import styles from './WorkspacePanels.module.css';

export function DeviceExplorer({
  devices,
  onSelect,
}: {
  devices: readonly DeviceSummary[];
  onSelect: (id: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [view, setView] = useState<'list' | 'grid'>('list');
  const id = useId();
  const matches = devices.filter(
    (device) =>
      (status === 'all' || device.status === status) &&
      `${device.name} ${device.id} ${device.floorId} ${device.location}`
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()),
  );
  return (
    <section className={styles.panel} aria-label="설비 탐색">
      <header className={styles.heading}>
        <div>
          <h2>설비 탐색</h2>
          <p>이름과 위치로 찾고, 설비를 선택해 상세 상태를 확인하세요.</p>
        </div>
        <Link className={`ab-button ${styles.compactButton}`} to="/registry">
          등록부 열기
        </Link>
      </header>
      <div className={styles.toolbar}>
        <label htmlFor={`${id}-search`}>
          설비 검색
          <input
            id={`${id}-search`}
            type="search"
            placeholder="설비 이름, 층, 위치"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label htmlFor={`${id}-status`}>
          설비 상태
          <select
            aria-label="설비 상태"
            id={`${id}-status`}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="all">모든 상태</option>
            {Object.entries(STATUS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className={styles.switcher} role="group" aria-label="설비 표시 방식">
          <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
            목록
          </button>
          <button type="button" aria-pressed={view === 'grid'} onClick={() => setView('grid')}>
            카드
          </button>
        </div>
      </div>
      <p className={styles.count} role="status">
        {devices.length}대 중 {matches.length}대 표시
      </p>
      {matches.length ? (
        <ul className={styles.devices} data-view={view}>
          {matches.map((device) => (
            <li key={device.id}>
              <button type="button" className={styles.device} onClick={() => onSelect(device.id)}>
                <strong>{device.name}</strong>
                <span>
                  {device.floorId} · {device.location}
                </span>
                <span className={styles.status} data-status={device.status}>
                  {STATUS_LABEL[device.status]}
                </span>
                <small>상세 보기</small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className={styles.empty}>
          <p>{devices.length ? '검색 조건에 맞는 설비가 없습니다.' : '등록된 설비가 없습니다.'}</p>
          {devices.length > 0 && (
            <button
              className="ab-button"
              type="button"
              onClick={() => {
                setSearch('');
                setStatus('all');
              }}
            >
              필터 초기화
            </button>
          )}
        </div>
      )}
    </section>
  );
}
