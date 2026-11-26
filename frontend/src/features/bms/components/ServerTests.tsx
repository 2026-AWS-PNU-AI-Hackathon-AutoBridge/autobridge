import { ScrollRegion } from '@/shared/ui';
import { describeApiError } from '@/shared/api/errors';
import { safeHttpUrl } from '@/shared/lib/safeUrl';
import { useState } from 'react';
import { Link } from 'react-router';
import { useRegression, useTestSummary } from '../api/queries';
import type { Regression, ServerTestSummary } from '../testing/server-tests';
import bms from './bms.module.css';
import { timeFormat } from './MetricValue';
import styles from './TestPanel.module.css';

type Loaded =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; summary: ServerTestSummary; regression: Regression };

/** 서버 시험 결과: D1 독립 시험 요약, D2 정기 회귀 기록. 공식 시험 결과는 이쪽이다. */
export function ServerTests() {
  const summary = useTestSummary();
  const regression = useRegression();
  const state: Loaded =
    summary.data && regression.data
      ? { status: 'ready', summary: summary.data, regression: regression.data }
      : summary.error || regression.error
        ? { status: 'error', message: describeApiError(summary.error ?? regression.error) }
        : { status: 'loading' };
  const reload = () => {
    void summary.refetch();
    void regression.refetch();
  };
  const [search, setSearch] = useState('');
  const [resultFilter, setResultFilter] = useState('all');
  const [date, setDate] = useState('');
  const reports =
    state.status === 'ready'
      ? state.summary.reports
          .filter(
            (r) =>
              `${r.deviceName ?? ''} ${r.jobId}`.toLowerCase().includes(search.toLowerCase()) &&
              (resultFilter === 'all' || r.passed === (resultFilter === 'pass')) &&
              (!date || new Date(r.checkedAt).toLocaleDateString('sv-SE') === date),
          )
          .sort(
            (a, b) =>
              Number(a.passed) - Number(b.passed) ||
              Date.parse(b.checkedAt) - Date.parse(a.checkedAt),
          )
      : [];

  return (
    <section className={styles.results} aria-labelledby="bms-server-tests">
      <div className={styles.resultsHead}>
        <h3 id="bms-server-tests" className={styles.blockTitle}>
          서버 독립 시험 · 정기 회귀
        </h3>
        <button type="button" className={styles.link} onClick={reload}>
          새로고침
        </button>
      </div>
      <p className={styles.note}>
        서버가 기준 데이터로 판정한 시험 결과입니다. 불합격 항목을 먼저 표시합니다.
      </p>

      {state.status === 'loading' && <p className={bms.message}>서버 시험 결과를 불러오는 중…</p>}
      {state.status === 'error' && (
        <div role="alert" className={bms.alert}>
          <p className={bms.message}>서버 시험 결과를 불러오지 못했습니다: {state.message}</p>
          <button type="button" className={bms.button} onClick={reload}>
            다시 시도
          </button>
        </div>
      )}
      {state.status === 'ready' && (
        <>
          <dl className={styles.serverKpis}>
            <div>
              <dt>시험 항목</dt>
              <dd>{state.summary.measured ? state.summary.jobsTested : '측정 전'}</dd>
            </div>
            <div data-tone="pass">
              <dt>통과</dt>
              <dd>{state.summary.measured ? state.summary.passed : '측정 전'}</dd>
            </div>
            <div data-tone="fail">
              <dt>불합격</dt>
              <dd>{state.summary.measured ? state.summary.failed : '측정 전'}</dd>
            </div>
          </dl>

          {state.summary.reports.length === 0 ? (
            // 작업별 보고서(D1 reports)가 없으면 검색 · 필터 · 근거 칸은 쓸 데가 없어 숨긴다
            <p className={styles.note} role="status">
              보고서 없음 · 아직 가상 미터 시험을 끝낸 작업이 없습니다. 위 숫자는 시험 항목
              기준입니다.
            </p>
          ) : (
            <>
              <div className="ab-record-filters">
                <input
                  aria-label="검사 기록 검색"
                  placeholder="설비 또는 작업 번호 검색"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <select
                  aria-label="검사 결과 필터"
                  value={resultFilter}
                  onChange={(e) => setResultFilter(e.target.value)}
                >
                  <option value="all">모든 결과</option>
                  <option value="fail">불합격</option>
                  <option value="pass">통과</option>
                </select>
                <input
                  type="date"
                  aria-label="검사 날짜"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <ScrollRegion label="서버 시험 결과 표" className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th scope="col">작업</th>
                      <th scope="col">설비</th>
                      <th scope="col">결과</th>
                      <th scope="col">시험 시각</th>
                      <th scope="col">
                        <span className={bms.srOnly}>근거</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.map((r) => (
                      <tr key={r.jobId} data-pass={r.passed}>
                        <th scope="row">
                          <span className={styles.rowName}>{r.jobId}</span>
                        </th>
                        <td>{r.deviceName ?? '이름 없음'}</td>
                        <td>
                          <span className={styles.pass} data-pass={r.passed}>
                            {r.passed ? '✓ 통과' : '✕ 불합격'}
                          </span>
                        </td>
                        <td>{new Date(r.checkedAt).toLocaleString('ko-KR')}</td>
                        <td>
                          {/* 근거 주소가 있으면 그 파일, 없으면 그 작업의 진행 · 로그 화면 */}
                          {safeHttpUrl(r.evidenceUrl) ? (
                            <a
                              className={styles.link}
                              href={safeHttpUrl(r.evidenceUrl)!}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`근거 — ${r.jobId} 시험 근거 열기`}
                            >
                              근거
                            </a>
                          ) : (
                            <Link
                              className={styles.link}
                              to={`/jobs/${encodeURIComponent(r.jobId)}`}
                              aria-label={`근거 — ${r.jobId} 작업 진행 · 로그 보기`}
                            >
                              근거
                            </Link>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollRegion>
              {!reports.length && <p role="status">조건에 맞는 검사 기록이 없습니다.</p>}
            </>
          )}

          <h4 className={styles.detailTitle}>정기 회귀 검사</h4>
          {state.regression.runs.length === 0 && (
            <p role="status">정기 회귀 검사 기록이 없습니다.</p>
          )}
          <ul className={styles.regression}>
            {state.regression.runs.map((r) => (
              <li key={r.id} data-ok={r.failed === 0}>
                <span className={styles.rowName}>{r.id}</span>
                <span>
                  {timeFormat.format(new Date(r.startedAt))}
                  {r.finishedAt === r.startedAt
                    ? ''
                    : r.finishedAt
                      ? ` ~ ${timeFormat.format(new Date(r.finishedAt))}`
                      : ' ~ 진행 중'}
                </span>
                <span>
                  {r.total !== null
                    ? `${r.passed}/${r.total} 통과`
                    : `통과율 ${Math.round((r.passRate ?? 0) * 100)}%`}
                  {r.failed > 0 && ` · 불합격 ${r.failed}`}
                </span>
              </li>
            ))}
          </ul>
          {!state.regression.evalScoresAvailable && (
            <p className={styles.note}>평가 점수 기록이 없습니다.</p>
          )}
        </>
      )}
    </section>
  );
}
