import { ScrollRegion } from '@/shared/ui';
import { useState } from 'react';
import { auditToCsv, type AuditCategory } from '../audit/audit-store';
import { mergeAudit, serverAuditEntries } from '../audit/server-audit';
import type { ControlRequest } from '../control/control-types';
import { useAudit } from '../hooks/useAudit';
import styles from './AuditPanel.module.css';
import bms from './bms.module.css';

const CATEGORIES: AuditCategory[] = ['진단', '제어', '조치', '시험', '시연 주입', '경보'];

const dateTime = new Intl.DateTimeFormat('ko-KR', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/**
 * 감사 기록: 진단·제어 요청·승인/거절·조치·시연 주입·경보 확인(이 브라우저 메모리의 화면 기록)에
 * 제어 제안 목록(E3)의 서버 감사 기록(audit[])을 합쳐 보여 준다.
 */
export function AuditPanel({ requests = [] }: { requests?: readonly ControlRequest[] }) {
  const local = useAudit();
  const server = serverAuditEntries(requests);
  const entries = mergeAudit(local, server);
  const [cats, setCats] = useState<ReadonlySet<AuditCategory>>(new Set(CATEGORIES));
  const [failOnly, setFailOnly] = useState(false);
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();
  const shown = entries.filter(
    (e) =>
      cats.has(e.category) &&
      (!failOnly || e.result === '실패') &&
      (!q || `${e.action} ${e.target} ${e.detail}`.toLowerCase().includes(q)),
  );

  function toggle(c: AuditCategory) {
    setCats((prev) => {
      const next = new Set(prev);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next;
    });
  }

  function exportCsv() {
    const blob = new Blob([auditToCsv(shown)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bms-audit-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <div>
          <h2 className={styles.title} tabIndex={-1}>
            감사 기록
          </h2>
          <p className={styles.sub}>
            <span>
              전체 {entries.length}건 · 표시 {shown.length}건
            </span>
          </p>
        </div>
        <button
          type="button"
          className={bms.button}
          onClick={exportCsv}
          disabled={shown.length === 0}
        >
          CSV로 내보내기
        </button>
      </div>
      <p className={styles.policy}>
        {server.length > 0
          ? `제어 제안의 서버 감사 기록 ${server.length}건을 함께 보여 줍니다. 그 밖의 줄은 이 탭에만 남는 화면 기록이며 새로고침하면 사라집니다.`
          : '이 탭에만 남는 화면 기록이며 새로고침하면 사라집니다. 서버에 저장되는 감사 기록이 아닙니다.'}
      </p>

      <div className={styles.filters}>
        <div className={styles.chips} role="group" aria-label="분류 필터">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={cats.has(c)}
              className={styles.chip}
              onClick={() => toggle(c)}
            >
              {c}
              <span className={styles.chipCount}>
                {entries.filter((e) => e.category === c).length}
              </span>
            </button>
          ))}
        </div>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={failOnly}
            onChange={(e) => setFailOnly(e.target.checked)}
          />
          실패만
        </label>
        <input
          className={styles.search}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="설비·요청 번호·내용 검색"
          aria-label="감사 기록 검색"
        />
      </div>

      {shown.length === 0 ? (
        <p className={styles.empty}>조건에 맞는 기록이 없습니다.</p>
      ) : (
        <ScrollRegion label="감사 기록 표" className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">시각</th>
                <th scope="col">분류</th>
                <th scope="col">동작</th>
                <th scope="col">대상</th>
                <th scope="col">내용</th>
                <th scope="col">결과</th>
                <th scope="col">행위자</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <tr key={e.id} data-result={e.result}>
                  <td className={styles.time}>{dateTime.format(new Date(e.at))}</td>
                  <td>
                    <span className={styles.cat} data-cat={e.category}>
                      {e.category}
                    </span>
                  </td>
                  <td className={styles.action}>{e.action}</td>
                  <td>{e.target}</td>
                  <td className={styles.detail}>{e.detail}</td>
                  <td>
                    <span className={styles.result} data-result={e.result}>
                      {e.result}
                    </span>
                  </td>
                  <td className={styles.actor}>{e.actor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
    </div>
  );
}
