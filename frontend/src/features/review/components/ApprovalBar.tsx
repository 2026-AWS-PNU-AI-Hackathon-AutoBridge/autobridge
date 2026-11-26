import type { RefObject } from 'react';
import { Link } from 'react-router';
import { Button, ConfirmDialog } from '@/shared/ui';
import type { Job, JobCreate } from '@/types/api';

const TRANSPORT_LABEL: Record<string, string> = {
  modbus_tcp: 'Modbus TCP',
  modbus_rtu: 'Modbus RTU',
  bacnet_ip: 'BACnet/IP',
};

/** 연동 요청 때 넣은 연결 정보 한 줄. 이 브라우저에서 요청한 작업이 아니면(입력이 없으면) null */
export function connectionSummary(input: JobCreate | undefined): string | null {
  if (!input) return null;
  const c = input.connection;
  const transport = TRANSPORT_LABEL[c.transport] ?? c.transport;
  const where =
    c.transport === 'modbus_rtu' ? `${c.baud ?? 38400} bps` : `${c.host ?? ''}:${c.port ?? ''}`;
  return `${transport} · ${where}`;
}

const REASON_ID = 'review-approval-reason';

/**
 * 아래 승인 막대: 남은 항목 · 승인 권한 안내, 산출물 ZIP, 최종 승인(B3, 관리자 전용) 또는 위치 지정 계속.
 * 멤버는 승인 버튼이 꺼져 있고, 왜 꺼졌는지 글로 보이며 버튼 설명(aria-describedby)으로도 잇는다.
 */
export function ApprovalBar({
  job,
  approved,
  isAdmin,
  blocked,
  downloading,
  onDownloadZip,
  onApprove,
  errorRef,
  connection,
}: {
  job: Job;
  approved: boolean;
  isAdmin: boolean;
  /** 읽기 전용 · 남은 항목 · 진행 중 · 편집 중이라 지금 승인할 수 없는지 */
  blocked: boolean;
  downloading: boolean;
  onDownloadZip: () => void;
  onApprove: () => Promise<unknown>;
  /** 승인이 실패하면 포커스를 옮길 오류 상자 */
  errorRef: RefObject<HTMLElement | null>;
  connection: string | null;
}) {
  const points = job.points?.length ?? 0;
  const device = job.device ? `${job.device.name}(${job.device.floor})` : '이 설비';
  return (
    <section className="ab-approvalbar">
      <div>
        <strong>
          {approved ? '최종 승인 완료 · 읽기 전용' : `남은 항목 검토 ${job.reviewLeft}건`}
        </strong>
        <p id={REASON_ID}>
          {isAdmin
            ? '관리자 승인 가능'
            : '관리자만 최종 승인할 수 있습니다. 관리자에게 요청하세요.'}
        </p>
      </div>
      <div className="ab-actions">
        <Button disabled={!approved || downloading} onClick={onDownloadZip}>
          ↓ 산출물 ZIP
        </Button>
        {approved ? (
          <Link className="ab-button primary" to={'/jobs/' + job.jobId + '/complete'}>
            위치 지정 계속하기 →
          </Link>
        ) : (
          <ConfirmDialog
            title="승인하고 연결"
            confirmLabel="승인하고 연결"
            disabled={blocked || !isAdmin}
            describedBy={REASON_ID}
            failureFocus={errorRef}
            onConfirm={onApprove}
          >
            <p>
              {device}의 포인트 {points}개를 확정하고 현장 연결을 요청합니다.
            </p>
            {connection && <p>연결 방식: {connection}</p>}
            <p>승인하면 프로파일과 산출물이 만들어지고, 설비 목록에 이 설비가 더해집니다.</p>
          </ConfirmDialog>
        )}
      </div>
    </section>
  );
}
