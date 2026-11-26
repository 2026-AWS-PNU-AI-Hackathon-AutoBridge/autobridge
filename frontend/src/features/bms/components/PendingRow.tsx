import { useEffect, useRef, useState, type RefObject } from 'react';
import { ApiError, describeApiError } from '@/shared/api/errors';
import { useRole } from '@/shared/api/queries';
import { useIdempotencyKey } from '@/shared/hooks/useIdempotencyKey';
import { commandLabel } from '../control/control-format';
import type { ControlRequest } from '../control/control-types';
import styles from './Control.module.css';
import { timeFormat } from './MetricValue';

export type Decide = (
  req: ControlRequest,
  decision: 'approve' | 'reject',
  note: string | null,
  /** 같은 결정을 다시 보낼 때는 같은 키를 쓴다(응답만 끊긴 경우 중복 처리 방지) */
  idempotencyKey: string,
) => Promise<void>;

type Mode = 'idle' | 'approve' | 'reject';
/** 다음 렌더 뒤 포커스를 옮길 곳 */
type FocusTarget = 'confirm' | 'approve' | 'reject' | 'error' | null;

/** 멤버에게 미리 보이는 이유(E4는 관리자 전용) */
export const ADMIN_ONLY_REASON = '관리자만 승인 · 거절할 수 있습니다. 관리자에게 요청하세요.';

export const RISK_LABEL: Record<NonNullable<ControlRequest['risk']>, string> = {
  low: '위험 낮음',
  medium: '위험 보통',
  high: '위험 높음',
};

/** 위험 등급. 서버 값이 없으면 지어내지 않고 "미정"으로 둔다. */
export function RiskBadge({ risk }: { risk: ControlRequest['risk'] }) {
  return (
    <span className={styles.risk} data-risk={risk ?? 'unknown'}>
      {risk ? RISK_LABEL[risk] : '위험도 미정'}
    </span>
  );
}

/** 결정 실패 문장. 권한 없음(403)이면 다음 할 일을 붙인다 */
function decisionError(err: unknown): string {
  if (err instanceof ApiError && err.status === 403) return `권한이 없습니다. ${ADMIN_ONLY_REASON}`;
  return describeApiError(err);
}

function formatRemaining(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 행 DOM id. 결정 뒤 다음 행으로 포커스를 옮길 때 쓴다 */
export const pendingRowId = (id: string) => `bms-cq-row-${id}`;

/** 승인 · 거절 흐름: 멱등 키, 중복 클릭 막기, 포커스 이동(확인 문구 → 돌아가기 → 실패 문장) */
function usePendingDecision(r: ControlRequest, onDecide: Decide) {
  const [mode, setModeState] = useState<Mode>('idle');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget>(null);
  /** 같은 순간에 여러 번 눌러도 요청은 한 번만 보낸다(버튼 비활성화는 다음 렌더링에야 반영되므로) */
  const inFlight = useRef(false);
  const key = useIdempotencyKey();
  const keyFor = useRef<string | null>(null);

  function setMode(next: Mode) {
    const back: FocusTarget = mode === 'reject' ? 'reject' : 'approve';
    setModeState(next);
    // 승인 단계에서는 확인 문구를 먼저 읽게 하고, 거절 단계는 사유 칸(autoFocus)이 받는다
    setFocusTarget(next === 'approve' ? 'confirm' : next === 'idle' ? back : null);
  }

  async function run(decision: 'approve' | 'reject') {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const memo = note.trim() || null;
    // 결정이나 메모가 바뀌면 다른 요청이므로 새 키를 쓴다
    const intent = `${decision}:${memo ?? ''}`;
    if (keyFor.current !== intent) {
      key.reset();
      keyFor.current = intent;
    }
    try {
      await onDecide(r, decision, memo, key.get());
      key.reset();
      keyFor.current = null;
    } catch (err) {
      // 목록이 다시 불러와지면 이 행은 사라질 수 있다. 남아 있으면 오류를 보여 주고 그 문장으로 포커스를 옮긴다.
      setError(decisionError(err));
      setBusy(false);
      setModeState('idle');
      setFocusTarget('error');
    } finally {
      inFlight.current = false;
    }
  }

  return { mode, setMode, note, setNote, busy, error, run, focusTarget };
}

/** 대기 중인 제어 제안 한 줄. 멤버에게는 결정 버튼을 끄고 이유를 보인다 */
export function PendingRow({
  request: r,
  now,
  floorLabel,
  highlight,
  onDecide,
}: {
  request: ControlRequest;
  now: number;
  floorLabel: string;
  highlight: boolean;
  onDecide: Decide;
}) {
  const d = usePendingDecision(r, onDecide);
  const { isAdmin } = useRole();
  const rowRef = useRef<HTMLLIElement>(null);
  const confirmRef = useRef<HTMLParagraphElement>(null);
  const approveRef = useRef<HTMLButtonElement>(null);
  const rejectRef = useRef<HTMLButtonElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const titleId = `${pendingRowId(r.id)}-title`;
  const reasonId = `${pendingRowId(r.id)}-admin`;

  useEffect(() => {
    if (highlight) rowRef.current?.focus();
  }, [highlight]);

  // 단계가 바뀌면 포커스를 옮긴다: 승인 → 확인 문구, 돌아가기 → 누른 버튼, 실패 → 오류 문장(없으면 행)
  const { focusTarget } = d;
  useEffect(() => {
    if (!focusTarget) return;
    const target = {
      confirm: confirmRef,
      approve: approveRef,
      reject: rejectRef,
      error: errorRef,
    }[focusTarget].current;
    (target ?? rowRef.current)?.focus();
  }, [focusTarget]);

  const left = now === 0 ? null : r.expiresAt === null ? null : Date.parse(r.expiresAt) - now;
  const expired = left !== null && left <= 0;
  const describedBy = isAdmin ? titleId : `${titleId} ${reasonId}`;

  return (
    <li
      ref={rowRef}
      id={pendingRowId(r.id)}
      tabIndex={-1}
      className={styles.row}
      data-status="pending"
      data-new={highlight}
      data-expired={expired}
    >
      <PendingSummary request={r} floorLabel={floorLabel} left={left} titleId={titleId} />

      {d.error && (
        <p ref={errorRef} role="alert" tabIndex={-1} className={styles.formError}>
          {d.error}
        </p>
      )}

      {expired && (
        <p className={styles.expiredNote}>
          만료되어 결정할 수 없습니다. 다음 목록 갱신 때 처리 이력으로 옮겨집니다.
        </p>
      )}

      {!expired && d.mode === 'idle' && (
        <div className={styles.rowActions}>
          <button
            ref={approveRef}
            type="button"
            className={styles.primarySmall}
            disabled={d.busy || !isAdmin}
            aria-describedby={describedBy}
            onClick={() => d.setMode('approve')}
          >
            승인
          </button>
          <button
            ref={rejectRef}
            type="button"
            className={styles.outline}
            disabled={d.busy || !isAdmin}
            aria-describedby={describedBy}
            onClick={() => d.setMode('reject')}
          >
            거절
          </button>
          {!isAdmin && (
            <span id={reasonId} className={styles.adminOnly}>
              {ADMIN_ONLY_REASON}
            </span>
          )}
        </div>
      )}

      {!expired && d.mode !== 'idle' && (
        <DecisionForm request={r} decision={d} confirmRef={confirmRef} titleId={titleId} />
      )}
    </li>
  );
}

/** 행 머리: 상태 · 번호 · 위험도 · 남은 시간, 명령, 이유 · 영향 · 근거 */
function PendingSummary({
  request: r,
  floorLabel,
  left,
  titleId,
}: {
  request: ControlRequest;
  floorLabel: string;
  left: number | null;
  titleId: string;
}) {
  const expired = left !== null && left <= 0;
  return (
    <>
      <div className={styles.rowHead}>
        <span className={styles.reqBadge} data-status="pending">
          승인 대기
        </span>
        <span className={styles.reqId}>
          {r.id}
          {r.version !== null && ` · v${r.version}`}
        </span>
        {r.origin === 'diagnosis' && <span className={styles.originTag}>진단 제안</span>}
        <RiskBadge risk={r.risk} />
        <span className={styles.expiry} data-urgent={left !== null && left < 2 * 60_000}>
          {left === null ? '' : expired ? '만료됨' : `만료까지 ${formatRemaining(left)}`}
        </span>
      </div>
      <div id={titleId} className={styles.reqCmd}>
        {r.deviceName} · <strong>{commandLabel(r.command)}</strong>
      </div>
      <div className={styles.reqMeta}>
        {floorLabel} · {r.deviceId} · 제안 {timeFormat.format(new Date(r.requestedAt))}
      </div>
      <div className={styles.reqReason}>제안 이유: {r.reason}</div>
      {r.impact && <div className={styles.reqReason}>영향: {r.impact}</div>}
      {r.evidence.length > 0 && (
        <details className={styles.evidence}>
          <summary>근거 {r.evidence.length}건</summary>
          <ul>
            {r.evidence.map((e, i) => (
              <li key={i}>
                {e.text}
                <span className={styles.evidencePage}>
                  {e.page === null ? '매뉴얼 쪽 정보 없음' : `매뉴얼 ${e.page}쪽`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** 승인 확인(무엇을 실행하는지 다시 말함) 또는 거절 사유 입력 */
function DecisionForm({
  request: r,
  decision: d,
  confirmRef,
  titleId,
}: {
  request: ControlRequest;
  decision: ReturnType<typeof usePendingDecision>;
  confirmRef: RefObject<HTMLParagraphElement | null>;
  titleId: string;
}) {
  const approve = d.mode === 'approve';
  const confirmId = `${titleId}-confirm`;
  return (
    <div className={styles.confirm}>
      {approve && (
        <p ref={confirmRef} id={confirmId} tabIndex={-1} className={styles.confirmText}>
          {r.deviceName}에 {commandLabel(r.command)} 명령을 실행합니다(
          {r.risk ? RISK_LABEL[r.risk] : '위험도 미정'})
          {r.version !== null && ` · 제안 v${r.version}`}.{r.impact && ` 영향: ${r.impact}.`}{' '}
          승인하면 서버가 만료 · 버전 · 허용 명령을 다시 검사한 뒤 실행합니다.
        </p>
      )}
      <label className={styles.field}>
        <span className={styles.fieldLabel}>
          {approve ? '승인 메모' : '거절 사유'} (선택 · 서버 감사 기록에 남음)
        </span>
        <textarea
          rows={2}
          maxLength={500}
          value={d.note}
          onChange={(e) => d.setNote(e.target.value)}
          className={styles.textarea}
          disabled={d.busy}
          // 거절 단계는 사유 칸에서 바로 시작한다(승인 단계는 확인 문구가 포커스를 받는다)
          autoFocus={!approve}
        />
      </label>
      <div className={styles.rowActions}>
        <button
          type="button"
          className={approve ? styles.primarySmall : styles.outline}
          disabled={d.busy}
          aria-describedby={approve ? confirmId : titleId}
          onClick={() => void d.run(approve ? 'approve' : 'reject')}
        >
          {d.busy ? '처리 중…' : approve ? '승인 확정' : '거절 확정'}
        </button>
        <button
          type="button"
          className={styles.textButton}
          disabled={d.busy}
          onClick={() => d.setMode('idle')}
        >
          돌아가기
        </button>
      </div>
    </div>
  );
}
