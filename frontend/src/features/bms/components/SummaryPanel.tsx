import { useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import { useBms } from '../BmsContext';
import { mergeAudit, serverAuditEntries } from '../audit/server-audit';
import { useAudit } from '../hooks/useAudit';
import { useTestRuns } from '../hooks/useTestRuns';
import { notificationTarget } from '../notifications/notifications';
import { commandLabel } from '../control/control-format';
import { diagnosisStore, recKey } from '../diagnosis/diagnosis-store';
import { floorPowerKw } from '../selectors';
import { evaluate } from '../testing/test-eval';
import bms from './bms.module.css';
import { Value, timeFormat } from './MetricValue';
import { STATUS_LABEL, worstStatus } from './status';
import { StatusGlyph } from './StatusGlyph';
import styles from './SummaryPanel.module.css';

const NOTIFY_LABEL = {
  proposed: '제안 도착',
  approved: '승인',
  rejected: '거절',
  alarm: '경보',
  job_done: '작업 완료',
  job_failed: '작업 실패',
} as const;

type Todo = {
  key: string;
  tone: 'fault' | 'warning' | 'offline' | 'info';
  text: string;
  sub: string;
  action: string;
  run: () => void;
};

/** 할 일 목록: 확인 안 한 경보 · 승인 대기 제어 · 처리하지 않은 점검 권고 · 최근 시험 불합격 */
function useTodos(): Todo[] {
  const { floors, alarms, requests, nav } = useBms();
  const diag = useSyncExternalStore(
    diagnosisStore.subscribe,
    diagnosisStore.getState,
    diagnosisStore.getState,
  );
  const tests = useTestRuns();
  const unack = alarms.filter((a) => !a.acknowledged);
  const pending = requests.filter((r) => r.status === 'pending');

  // 설비별 최근 진단 작업(E2). 처리하지 않은 점검 권고만 센다(제어 제안은 승인 대기열에서 센다).
  const diagJobs = [...diag.jobs.values()];
  const doneJobs = diagJobs.filter((j) => j.status === 'DONE');
  const latestDiag = diagJobs.sort((a, b) => b.requestedAt - a.requestedAt)[0] ?? null;
  const openRecs = doneJobs.flatMap((j) =>
    (j.finding?.recommendations ?? []).filter(
      (r) => r.type === 'inspection' && !diag.actions.has(recKey(j.jobId, r.id)),
    ),
  );
  const latestTest = tests.runs[0] ?? null;
  const testFailed = latestTest ? evaluate(latestTest).filter((r) => !r.pass).length : 0;

  const todos: Todo[] = [
    ...unack.slice(0, 4).map<Todo>((a) => ({
      key: `alarm-${a.deviceId}`,
      tone: a.status,
      text: `[${STATUS_LABEL[a.status]}] ${a.deviceName}`,
      sub: `${floors.find((f) => f.id === a.floorId)?.label ?? a.floorId} · ${a.location}`,
      action: '설비 보기',
      run: () => nav.focusDevice(a.floorId, a.deviceId),
    })),
    ...pending.slice(0, 3).map<Todo>((r) => ({
      key: `req-${r.id}`,
      tone: 'info',
      text: `제어 요청 승인 대기 · ${r.deviceName} ${commandLabel(r.command)}`,
      sub: `${r.id}${r.origin === 'diagnosis' ? ' · 진단 제안' : ''}`,
      action: '대기열',
      run: () => nav.showInQueue(r.id),
    })),
  ];
  if (openRecs.length > 0 && latestDiag) {
    todos.push({
      key: 'recs',
      tone: 'info',
      text: `처리하지 않은 점검 권고 ${openRecs.length}건`,
      sub: `진단 ${doneJobs.length}건 기준 · 최근 ${timeFormat.format(new Date(latestDiag.requestedAt))}`,
      action: '진단·제안',
      run: () => nav.changeView('diagnosis'),
    });
  }
  if (latestTest && latestTest.state !== 'running' && testFailed > 0) {
    todos.push({
      key: 'test',
      tone: 'warning',
      text: `최근 시험 ${latestTest.id} 불합격 ${testFailed}대`,
      sub: `${timeFormat.format(new Date(latestTest.startedAt))} 시작`,
      action: '시험 측정',
      run: () => nav.changeView('test'),
    });
  }
  return todos;
}

/** 홈 요약: 할 일 · 층별 상태 · 최근 활동 · 알림. 모든 값은 다른 화면과 같은 데이터에서 계산한다. */
export function SummaryPanel() {
  return (
    <div className={styles.panel}>
      <div className={styles.cols}>
        <TodoList />
        <FloorSummary />
      </div>
      <RecentActivity />
      <NotificationList />
    </div>
  );
}

function TodoList() {
  const todos = useTodos();
  return (
    <section className={styles.block} aria-labelledby="bms-todo-title">
      <h3 id="bms-todo-title" className={styles.blockTitle}>
        지금 확인할 일 <span className={styles.count}>{todos.length}</span>
      </h3>
      {todos.length === 0 ? (
        <p className={styles.empty}>확인할 일이 없습니다.</p>
      ) : (
        <ul className={styles.todos}>
          {todos.map((t) => (
            <li
              key={t.key}
              className={`${styles.todo} ${bms.tone}`}
              data-status={t.tone === 'info' ? undefined : t.tone}
              data-info={t.tone === 'info'}
            >
              {t.tone !== 'info' && <StatusGlyph status={t.tone} />}
              <span className={styles.todoMain}>
                <span className={styles.todoText}>{t.text}</span>
                <span className={styles.todoSub}>{t.sub}</span>
              </span>
              <button type="button" className={styles.todoBtn} onClick={t.run}>
                {t.action}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function FloorSummary() {
  const { floors, devices, snapshot, nav } = useBms();
  return (
    <section className={styles.block} aria-labelledby="bms-floor-sum-title">
      <h3 id="bms-floor-sum-title" className={styles.blockTitle}>
        층별 상태
      </h3>
      <ul className={styles.floorGrid}>
        {floors.map((f) => {
          const fd = devices.filter((d) => d.floorId === f.id);
          const st = worstStatus(fd.map((d) => d.status));
          const kw = snapshot ? floorPowerKw(snapshot.items, f.id).value : null;
          return (
            <li key={f.id}>
              <button
                type="button"
                className={`${styles.floorTile} ${bms.tone}`}
                data-status={st ?? 'none'}
                onClick={() => nav.openFloor(f.id)}
              >
                <span className={styles.floorName}>{f.label}</span>
                <span className={styles.floorStatus}>
                  <StatusGlyph status={st} />
                  {st ? STATUS_LABEL[st] : '설비 없음'}
                </span>
                <span className={styles.floorKw}>
                  <Value value={kw} unit="kW" />
                </span>
                <span className={styles.floorSub}>
                  {f.usage} · 설비 {fd.length}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function RecentActivity() {
  const { requests, nav } = useBms();
  // 화면 기록 + 제어 제안의 서버 감사 기록(E3 audit[])
  const audit = mergeAudit(useAudit(), serverAuditEntries(requests));
  return (
    <section className={styles.block} aria-labelledby="bms-recent-title">
      <div className={styles.blockHead}>
        <h3 id="bms-recent-title" className={styles.blockTitle}>
          최근 활동
        </h3>
        <button type="button" className={styles.link} onClick={() => nav.changeView('audit')}>
          감사 기록 전체 보기
        </button>
      </div>
      {audit.length === 0 ? (
        <p className={styles.empty}>기록이 없습니다.</p>
      ) : (
        <ol className={styles.activity}>
          {audit.slice(0, 6).map((e) => (
            <li key={e.id} data-result={e.result}>
              <time dateTime={new Date(e.at).toISOString()}>
                {timeFormat.format(new Date(e.at))}
              </time>
              <span className={styles.actCat}>{e.category}</span>
              <span className={styles.actText}>
                {e.action} · {e.target}
                {e.result === '실패' && <strong className={styles.fail}> (실패)</strong>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function NotificationList() {
  const { notifications, requests, nav, devices } = useBms();
  const pending = requests.filter((r) => r.status === 'pending');
  /**
   * 링크 이름: 보이는 글(예: "진단 · 제어") 뒤에 어느 설비 · 작업인지 붙인다. 알림마다 같은 이름이 반복되면
   * 링크 목록에서 구별할 수 없다(WCAG 2.4.4). 보이는 글로 시작해야 음성 입력으로도 누를 수 있다(2.5.3)
   */
  const linkName = (label: string, n: (typeof notifications)[number]) => {
    const device = n.deviceId ? devices.find((d) => d.id === n.deviceId) : undefined;
    const subject = device?.name ?? n.deviceId ?? n.jobId ?? n.message;
    return `${label}: ${subject}`;
  };
  return (
    <section className={styles.block} aria-labelledby="bms-notify-title">
      <div className={styles.blockHead}>
        <h3 id="bms-notify-title" className={styles.blockTitle}>
          알림
        </h3>
      </div>
      {notifications.length === 0 ? (
        <p className={styles.empty}>알림이 없습니다.</p>
      ) : (
        <ol className={styles.activity}>
          {notifications.slice(0, 6).map((n) => {
            // E5의 linkScreen · deviceId · jobId로 갈 곳을 정한다(대기열 · 진단 · 작업 · 설비)
            const target = notificationTarget(
              n,
              (deviceId) => pending.find((r) => r.deviceId === deviceId)?.id ?? null,
            );
            return (
              <li key={n.id} data-kind={n.kind}>
                <time dateTime={n.at}>{timeFormat.format(new Date(n.at))}</time>
                <span className={styles.actCat}>{NOTIFY_LABEL[n.kind]}</span>
                <span className={styles.actText}>
                  {n.message}{' '}
                  {target?.kind === 'queue' && (
                    <button
                      type="button"
                      className={styles.link}
                      onClick={() => nav.showInQueue(target.requestId)}
                      aria-label={linkName(target.label, n)}
                    >
                      {target.label}
                    </button>
                  )}
                  {target?.kind === 'path' && (
                    <Link
                      className={styles.link}
                      to={target.to}
                      aria-label={linkName(target.label, n)}
                    >
                      {target.label}
                    </Link>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
