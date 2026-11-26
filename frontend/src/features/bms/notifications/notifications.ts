// 알림 (계약 E5). GET /api/v1/notifications → 경보(alarm) · 제어 제안(approval) · 승인 · 거절 · 작업 끝 알림.
// 변환은 model/tests.ts가, 주기 조회는 api/queries.ts의 useNotificationFeed가 한다.

export type Notification = {
  id: string;
  at: string;
  /** 계약 E5 type: approval → proposed, control_approved → approved, control_rejected → rejected, 나머지는 그대로 */
  kind: 'proposed' | 'approved' | 'rejected' | 'alarm' | 'job_done' | 'job_failed';
  /** 계약 E5에는 제어 요청 ID가 없다 — linkScreen=control이면 그 설비의 대기 중 제안을 찾는다 */
  requestId: string | null;
  deviceId: string | null;
  /** 계약 E5 jobId: 작업 알림이 가리키는 작업 */
  jobId: string | null;
  /** 계약 E5 linkScreen: 알림을 누르면 갈 화면(예: "control") */
  linkScreen: string | null;
  message: string;
};

/** 알림에서 갈 곳: 승인 대기열의 그 제안 · 앱 안 주소 · 없음 */
type NotificationTarget =
  | { kind: 'queue'; requestId: string; label: string }
  | { kind: 'path'; to: string; label: string }
  | null;

/**
 * E5 알림의 실제 칸(linkScreen · deviceId · jobId)으로 갈 화면을 정한다.
 * - 제어 제안 번호가 있거나, linkScreen=control이고 그 설비의 대기 중 제안이 있으면 → 승인 대기열의 그 제안
 * - linkScreen=control → /control
 * - 작업 번호(jobId)가 있으면 → /jobs/{jobId} (linkScreen=review면 검토 화면)
 * - 설비(deviceId)가 있으면 → /bms?device=…
 */
export function notificationTarget(
  n: Notification,
  pendingRequestOf: (deviceId: string) => string | null = () => null,
): NotificationTarget {
  if (n.requestId) return { kind: 'queue', requestId: n.requestId, label: '대기열' };
  const screen = n.linkScreen ?? '';
  if (screen === 'control') {
    const pending = n.deviceId ? pendingRequestOf(n.deviceId) : null;
    if (pending) return { kind: 'queue', requestId: pending, label: '대기열' };
    return { kind: 'path', to: '/control', label: '진단 · 제어' };
  }
  if (n.jobId) {
    const job = `/jobs/${encodeURIComponent(n.jobId)}`;
    return screen === 'review'
      ? { kind: 'path', to: `${job}/review`, label: '검토 화면' }
      : { kind: 'path', to: job, label: '작업 보기' };
  }
  if (n.deviceId)
    return {
      kind: 'path',
      to: `/bms?${new URLSearchParams({ device: n.deviceId }).toString()}`,
      label: '설비 보기',
    };
  return null;
}
