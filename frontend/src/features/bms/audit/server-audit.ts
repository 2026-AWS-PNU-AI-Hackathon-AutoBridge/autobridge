// 서버 감사 기록(계약 E3 control-requests.items[].audit[]) → 화면 감사 기록 줄.
// 화면 감사 기록(audit-store, 이 브라우저 메모리)과 합쳐 AuditPanel · 제어 감사 타임라인에 보여 준다.
// E3에는 설비 이름 · 층이 없어 설비 목록(C1)과 deviceId로 맞춰 채운다(withDeviceInfo).

import type { ControlRequest } from '../control/control-types';
import type { DeviceSummary } from '../types';
import type { AuditEntry } from './audit-store';

/** 서버 action 값(백엔드 ControlService · ShadowCommandReconciler, 운영 Agent) → 화면 동작 이름 */
const ACTION_LABEL: Record<string, string> = {
  proposed: '제안 등록',
  approved: '승인',
  rejected: '거절',
  executing: '실행 시작',
  written: '쓰기 완료',
  readback_ok: '다시 읽어 확인',
  readback_mismatch: '다시 읽기 불일치',
  failed: '실행 실패',
  denied_without_approval: '승인 없이 실행 거부',
  blocked: '위험 명령 차단',
  expired: '제안 만료',
};

/** 실패로 표시할 서버 action */
const FAILED = new Set(['failed', 'readback_mismatch', 'denied_without_approval']);

function auditActionLabel(action: string): string {
  return ACTION_LABEL[action] ?? action;
}

/** 감사 기록의 대상 칸: "요청 번호 · 설비 이름 (층)" — 제어 감사 타임라인이 요청 번호로 묶는다 */
function controlTarget(req: Pick<ControlRequest, 'id' | 'deviceName' | 'floorId'>): string {
  return `${req.id} · ${req.deviceName}${req.floorId ? ` (${req.floorId})` : ''}`;
}

/**
 * E3에 없는 설비 이름 · 층을 C1 목록에서 채운다. 서버가 준 값(설비 ID와 다른 이름, 층)이 있으면 그대로 둔다.
 */
export function withDeviceInfo(
  requests: readonly ControlRequest[],
  devices: readonly DeviceSummary[],
): ControlRequest[] {
  if (devices.length === 0) return [...requests];
  const byId = new Map(devices.map((d) => [d.id, d]));
  return requests.map((r) => {
    const d = byId.get(r.deviceId);
    if (!d) return r;
    const name = r.deviceName && r.deviceName !== r.deviceId ? r.deviceName : d.name;
    const floorId = r.floorId || d.floorId;
    return name === r.deviceName && floorId === r.floorId ? r : { ...r, deviceName: name, floorId };
  });
}

/** 제어 제안들의 서버 감사 기록 → 화면 감사 기록 줄(최신순). id는 화면 기록과 겹치지 않게 문자열 */
export function serverAuditEntries(requests: readonly ControlRequest[]): AuditEntry[] {
  const out: AuditEntry[] = [];
  for (const r of requests) {
    r.audit.forEach((a, i) => {
      const at = Date.parse(a.ts);
      if (!Number.isFinite(at)) return;
      out.push({
        id: `srv:${r.id}:${i}`,
        at,
        category: '제어',
        action: auditActionLabel(a.action),
        target: controlTarget(r),
        detail: [a.detail, '서버 감사 기록'].filter(Boolean).join(' · '),
        result: FAILED.has(a.action) ? '실패' : '성공',
        actor: a.actor,
        source: 'server',
      });
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** 화면 기록과 서버 기록을 최신순으로 합친다 */
export function mergeAudit(
  local: readonly AuditEntry[],
  server: readonly AuditEntry[],
): readonly AuditEntry[] {
  if (server.length === 0) return local;
  return [...local, ...server].sort((a, b) => b.at - a.at);
}
