import { useRef, type ButtonHTMLAttributes, type ReactNode, type Ref, type RefObject } from 'react';
import { ApiError, describeApiError } from '@/shared/api/errors';
import { ScrollRegion } from './ScrollRegion';
export { ScrollRegion } from './ScrollRegion';
export function Button({
  primary = false,
  className = '',
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button
      type={type}
      {...props}
      className={`ab-button ${primary ? 'primary' : ''} ${className}`}
    />
  );
}
export function StatusBadge({ children, status = '' }: { children: ReactNode; status?: string }) {
  return (
    <span
      className={
        'ab-status ' +
        (['review', 'pending', 'delayed', 'needs_human'].includes(status)
          ? 'warning'
          : ['failed', 'offline', 'alarm'].includes(status)
            ? 'error'
            : ['repairing', 'agent_edited'].includes(status)
              ? 'agent'
              : 'ok')
      }
    >
      {typeof children === 'string'
        ? ((
            {
              queued: '대기',
              running: '처리 중',
              repairing: '수리 중',
              review: '검토 대기',
              approved: '승인 완료',
              done: '완료',
              failed: '실패',
              needs_human: '확인 필요',
            } as Record<string, string>
          )[children] ?? children)
        : children}
    </span>
  );
}
export function Notice({ children }: { children: ReactNode }) {
  return <div className="ab-notice">{children}</div>;
}
export function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="ab-content" data-screen={title}>
      <header className="ab-pagehead">
        <div>
          <p className="ab-kicker">AUTOBRIDGE / ENGINEERING WORKSPACE</p>
          <h1 tabIndex={-1}>{title}</h1>
        </div>
      </header>
      {children}
    </div>
  );
}
/**
 * 오류 상자(role=alert). tabIndex=-1이라 실패 뒤 포커스를 옮겨 올 수 있다 — 누른 버튼이 사라지거나 꺼져도
 * 키보드 · 화면 낭독기 사용자가 오류 문장에서 이어 간다. ref로 그 자리를 받는다.
 */
export function ErrorBox({
  error,
  retry,
  ref,
}: {
  error: unknown;
  retry?: () => void;
  ref?: Ref<HTMLDivElement>;
}) {
  if (!error) return null;
  const requestId = error instanceof ApiError ? error.requestId : null;
  return (
    <div className="ab-error" role="alert" tabIndex={-1} ref={ref}>
      {describeApiError(error)}
      {requestId && <small>요청 ID {requestId}</small>}
      {retry && <Button onClick={retry}>다시 시도</Button>}
    </div>
  );
}
export function Loading() {
  return (
    <div className="skeleton" role="status" aria-label="불러오는 중">
      <div />
      <div />
      <div />
    </div>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <b>표시할 데이터가 없습니다.</b>
      <p>{children}</p>
    </div>
  );
}
export function Toast({ error, message }: { error?: unknown; message?: string }) {
  return (
    <div role={error ? 'alert' : 'status'} className={error ? 'ab-error' : 'ab-feedback'}>
      {error ? describeApiError(error) : message}
    </div>
  );
}
export function PointValue({
  name,
  value,
  unit,
  measured = true,
}: {
  name: string;
  value: number | null | undefined;
  unit: string;
  measured?: boolean;
}) {
  return (
    <div>
      <span>{name}</span>
      <strong>
        {!measured
          ? '측정 전'
          : value == null
            ? '—'
            : value.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}
        <small>{measured && value != null ? ' ' + unit : ''}</small>
      </strong>
    </div>
  );
}
/** 표. 넘치면 label 이름으로 Tab이 닿는 스크롤 영역이 된다(ScrollRegion) */
export function DataTable({
  label,
  headers,
  rows,
}: {
  /** 표 이름(예: "버전 기록"). 스크롤 영역의 이름으로 낭독된다 */
  label: string;
  headers: string[];
  rows: ReactNode[][];
}) {
  return (
    <ScrollRegion label={label}>
      <table className="ab-table">
        <thead>
          <tr>
            {headers.map((x) => (
              <th key={x}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, n) => (
                <td key={n}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
}
/**
 * 위험한 쓰기의 확인 단계. 여는 버튼(title) → 대화 상자 → "돌아가기"(먼저 포커스) 또는 확정(confirmLabel).
 * onConfirm이 Promise를 돌려주면 대화 상자를 닫고 기다린다. 실패하면 failureFocus(보통 ErrorBox)로 포커스를
 * 옮긴다 — 여는 버튼이 꺼져 있어 포커스가 body로 사라지지 않게 한다.
 */
export function ConfirmDialog({
  title,
  children,
  onConfirm,
  disabled = false,
  confirmLabel = '확정',
  describedBy,
  failureFocus,
}: {
  title: string;
  children: ReactNode;
  onConfirm: () => unknown;
  disabled?: boolean;
  /** 대화 상자 안 확정 버튼 이름. 무엇을 하는지 말하는 동사로 쓴다 */
  confirmLabel?: string;
  /** 여는 버튼을 설명하는 요소 id(예: 왜 꺼져 있는지) */
  describedBy?: string;
  failureFocus?: RefObject<HTMLElement | null>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  async function confirm() {
    dialog.current?.close();
    try {
      await onConfirm();
    } catch {
      // 오류 상자가 그려진 뒤에 옮긴다. 오류 상자가 없으면 여는 버튼으로 돌아간다
      setTimeout(() => (failureFocus?.current ?? opener.current)?.focus(), 0);
    }
  }
  return (
    <>
      <Button
        ref={opener}
        primary
        disabled={disabled}
        aria-describedby={describedBy}
        onClick={() => dialog.current?.showModal()}
      >
        {title}
      </Button>
      <dialog className="ab-dialog" aria-label={title} ref={dialog}>
        <h2>{title}</h2>
        {children}
        <div className="ab-actions">
          <Button autoFocus onClick={() => dialog.current?.close()}>
            돌아가기
          </Button>
          <Button primary onClick={() => void confirm()}>
            {confirmLabel}
          </Button>
        </div>
      </dialog>
    </>
  );
}
