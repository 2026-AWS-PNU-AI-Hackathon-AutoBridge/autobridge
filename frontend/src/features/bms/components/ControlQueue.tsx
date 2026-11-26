import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { commandLabel, REQUEST_STATUS_LABEL } from '../control/control-format';
import type { ControlRequest } from '../control/control-types';
import { useNow } from '../hooks/useNow';
import type { FloorConfig } from '../types';
import bms from './bms.module.css';
import styles from './Control.module.css';
import { timeFormat } from './MetricValue';
import { PendingRow, RiskBadge, pendingRowId, type Decide } from './PendingRow';

export type QueueTab = 'pending' | 'history';

type Props = {
  requests: readonly ControlRequest[];
  state: 'loading' | 'ready' | 'error';
  error: string | null;
  notice: string | null;
  floors: readonly FloorConfig[];
  tab: QueueTab;
  onTabChange: (tab: QueueTab) => void;
  /** 방금 등록된 제안. 대기 목록에서 강조하고 포커스한다. */
  highlightId: string | null;
  onDecide: Decide;
  onRetry: () => void;
  onDismissNotice: () => void;
};

const TABS: { id: QueueTab; label: string }[] = [
  { id: 'pending', label: '승인 대기' },
  { id: 'history', label: '처리 이력' },
];

/**
 * 결정이 끝나 행이 대기 목록에서 빠지면 포커스가 body로 사라지지 않게 다음 행(없으면 목록 제목)으로 옮긴다.
 * 목표는 상태로 두고, 같은 목표를 두 번 옮기지 않게 처리한 번호를 ref에 적는다.
 */
function useFocusAfterDecision(pending: readonly ControlRequest[], onDecide: Decide) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [target, setTarget] = useState<{ id: string | null; n: number } | null>(null);
  const done = useRef(0);
  useEffect(() => {
    if (!target || target.n === done.current) return;
    done.current = target.n;
    const row = target.id ? document.getElementById(pendingRowId(target.id)) : null;
    (row ?? titleRef.current)?.focus();
  }, [target]);
  const decide: Decide = async (req, ...rest) => {
    const i = pending.findIndex((p) => p.id === req.id);
    const next = pending[i + 1] ?? pending[i - 1] ?? null;
    await onDecide(req, ...rest);
    setTarget((t) => ({ id: next?.id ?? null, n: (t?.n ?? 0) + 1 }));
  };
  return { titleRef, decide };
}

/**
 * 제어 제안 대기열(E3)과 승인·거절(E4).
 * 제안은 AI 진단이 만들고 승인 권장 마감(E3 expiresAt, 생성 후 30분)이 있다. 직접 요청·취소는 없다.
 * 승인 메모 · 거절 사유는 E4 note로 서버 감사 기록(E3 audit)에 남는다.
 */
export function ControlQueue(props: Props) {
  const { requests, state, error, notice, floors, tab, onTabChange, highlightId } = props;
  const now = useNow(1_000);
  const pending = requests.filter((r) => r.status === 'pending');
  const done = requests.filter((r) => r.status !== 'pending');
  const tabRefs = useRef<Record<QueueTab, HTMLButtonElement | null>>({
    pending: null,
    history: null,
  });
  const floorLabel = (id: string) => floors.find((f) => f.id === id)?.label ?? id;
  const { titleRef, decide } = useFocusAfterDecision(pending, props.onDecide);

  function onTabKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next: QueueTab = tab === 'pending' ? 'history' : 'pending';
    onTabChange(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <section
      id="bms-control-queue"
      className={styles.queue}
      aria-labelledby="bms-control-queue-title"
    >
      <div className={styles.queueHead}>
        <h2 ref={titleRef} id="bms-control-queue-title" className={styles.queueTitle} tabIndex={-1}>
          제어 제안 승인
        </h2>
      </div>
      <p className={styles.policy}>
        제안의 변경 내용과 근거를 확인한 뒤 승인하거나 거절하세요. 제안은 생성 후 30분 안에 결정해야
        합니다.
      </p>

      {notice && (
        <div role="alert" className={styles.notice}>
          <span>{notice}</span>
          <button type="button" className={styles.textButton} onClick={props.onDismissNotice}>
            닫기
          </button>
        </div>
      )}

      <div role="tablist" aria-label="제어 제안 보기" className={styles.tabs}>
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`bms-cq-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`bms-cq-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className={styles.tab}
            onClick={() => onTabChange(t.id)}
            onKeyDown={onTabKey}
          >
            {t.label}
            <span className={styles.tabCount}>
              {t.id === 'pending' ? pending.length : done.length}
            </span>
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={`bms-cq-panel-${tab}`}
        aria-labelledby={`bms-cq-tab-${tab}`}
        className={styles.tabPanel}
      >
        {state === 'loading' && requests.length === 0 && (
          <p className={bms.message}>제어 제안을 불러오는 중…</p>
        )}
        {state === 'error' && (
          <div role="alert" className={bms.alert}>
            <p className={bms.message}>제어 제안을 불러오지 못했습니다: {error}</p>
            <button type="button" className={bms.button} onClick={props.onRetry}>
              다시 시도
            </button>
          </div>
        )}
        {state !== 'loading' || requests.length > 0 ? (
          tab === 'pending' ? (
            pending.length === 0 ? (
              <p className={styles.empty}>
                승인을 기다리는 제안이 없습니다. 진단·제안 화면에서 제안이 만들어지면 여기에
                나타납니다.
              </p>
            ) : (
              <ul className={styles.list}>
                {pending.map((r) => (
                  <PendingRow
                    key={r.id}
                    request={r}
                    now={now}
                    floorLabel={floorLabel(r.floorId)}
                    highlight={r.id === highlightId}
                    onDecide={decide}
                  />
                ))}
              </ul>
            )
          ) : done.length === 0 ? (
            <p className={styles.empty}>처리된 제안이 없습니다.</p>
          ) : (
            <ul className={styles.list}>
              {done.map((r) => (
                <HistoryRow key={r.id} request={r} floorLabel={floorLabel(r.floorId)} />
              ))}
            </ul>
          )
        ) : null}
      </div>
    </section>
  );
}

/** 서버 감사 기록(E3 audit)에 남은 결정 메모(E4 note) */
function decisionNote(r: ControlRequest): string | null {
  return (
    r.audit.find((a) => (a.action === 'approved' || a.action === 'rejected') && a.detail)?.detail ??
    null
  );
}

/** 처리 이력 한 줄 */
function HistoryRow({ request: r, floorLabel }: { request: ControlRequest; floorLabel: string }) {
  const note = decisionNote(r);
  return (
    <li className={styles.row} data-status={r.status}>
      <div className={styles.rowHead}>
        <span className={styles.reqBadge} data-status={r.status}>
          {REQUEST_STATUS_LABEL[r.status]}
        </span>
        <span className={styles.reqId}>
          {r.id}
          {r.version !== null && ` · v${r.version}`}
        </span>
        {r.origin === 'diagnosis' && <span className={styles.originTag}>진단 제안</span>}
        <RiskBadge risk={r.risk} />
      </div>
      <div className={styles.reqCmd}>
        {r.deviceName} · {commandLabel(r.command)}
      </div>
      <div className={styles.reqMeta}>
        {floorLabel} · 제안 {timeFormat.format(new Date(r.requestedAt))}
        {r.decidedAt &&
          ` · ${r.status === 'expired' ? '만료' : r.status === 'closed' ? '목록에서 빠짐' : '처리'} ${timeFormat.format(new Date(r.decidedAt))}`}
      </div>
      <div className={styles.reqReason}>제안 이유: {r.reason}</div>
      {r.impact && <div className={styles.reqReason}>영향: {r.impact}</div>}
      {note && (
        <div className={styles.reqReason}>
          {r.status === 'rejected' ? '거절 사유' : '승인 메모'}: {note}
        </div>
      )}
      {r.status === 'approved' && <ExecSteps execution={r.execution} />}
      {r.status === 'closed' && (
        <div className={styles.closedNote}>
          서버 대기 목록에서 빠졌습니다. 다른 곳에서 처리됐을 수 있으며, 결과는 이 화면에서 확인할
          수 없습니다.
        </div>
      )}
    </li>
  );
}

type StepState = 'done' | 'active' | 'failed' | 'off';

/** 승인 → 쓰기 → 다시 읽어 확인. execution 값으로만 그린다. */
function execSteps(
  execution: ControlRequest['execution'],
): { label: string; state: StepState; note?: string }[] {
  switch (execution) {
    case 'queued':
      return [
        { label: '승인', state: 'done' },
        { label: '쓰기', state: 'active', note: '서버가 장비에 쓰는 중' },
        { label: '다시 읽기 확인', state: 'off' },
      ];
    case 'done':
      return [
        { label: '승인', state: 'done' },
        { label: '쓰기', state: 'done' },
        { label: '다시 읽기 확인', state: 'done' },
      ];
    case 'failed':
      return [
        { label: '승인', state: 'done' },
        { label: '쓰기', state: 'failed', note: '서버가 실행 실패를 알렸습니다' },
        { label: '다시 읽기 확인', state: 'off' },
      ];
    default:
      return [
        { label: '승인', state: 'done' },
        { label: '쓰기', state: 'off', note: '실행 대기' },
        { label: '다시 읽기 확인', state: 'off' },
      ];
  }
}

function ExecSteps({ execution }: { execution: ControlRequest['execution'] }) {
  return (
    <ol className={styles.steps} aria-label="실행 단계">
      {execSteps(execution).map((st) => (
        <li key={st.label} className={styles.stepItem} data-state={st.state}>
          <span className={styles.stepLabel}>{st.label}</span>
          {st.note && <span className={styles.stepNote}>{st.note}</span>}
        </li>
      ))}
    </ol>
  );
}
