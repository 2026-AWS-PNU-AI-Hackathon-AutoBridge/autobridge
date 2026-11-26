// 제어 제안 계약 응답 → 화면 모델: E3 목록 · E4 결정 결과.

import { CONTROL_STATUSES, RISK_LEVELS, oneOf, type ControlStatus } from '@/shared/lib/status';
import type { Schema } from '@/types/api';
import type { ControlRequest } from '../control/control-types';
import { known } from './check';

/** 계약 상태 → 화면 상태 · 실행 단계 (docs/backend/data-model.md 제어 상태 전이) */
const CONTROL_STATE: Record<ControlStatus, Pick<ControlRequest, 'status' | 'execution'>> = {
  pending: { status: 'pending', execution: 'not-connected' },
  approved: { status: 'approved', execution: 'queued' },
  executing: { status: 'approved', execution: 'queued' },
  done: { status: 'approved', execution: 'done' },
  failed: { status: 'approved', execution: 'failed' },
  rejected: { status: 'rejected', execution: 'not-connected' },
};

type ControlItem = Schema<'ControlList'>['items'][number];

/** 근거 한 줄: "16행 · 원문"(쪽 번호는 화면이 따로 보인다) */
function evidenceText(e: ControlItem['evidence']): string {
  return e.row === null ? e.text : `${e.row}행 · ${e.text}`;
}

/**
 * E3 제안 한 건. 운영 Agent가 낸 제안(proposedBy가 …agent)은 "진단 제안"으로 표시한다.
 * deviceName · floor · expiresAt · version이 없으면 설비 ID · 빈 값 · null로 둔다.
 */
function controlRequestFromApi(item: ControlItem, index = 0): ControlRequest {
  const what = `제어 제안 목록(E3) ${index + 1}번째 항목`;
  const state = CONTROL_STATE[known(CONTROL_STATUSES, item.status, `${what} status`)];
  return {
    id: item.requestId,
    origin: item.proposedBy.endsWith('agent') ? 'diagnosis' : 'manual',
    diagnosisRef: null,
    version: item.version ?? null,
    deviceId: item.deviceId,
    deviceName: item.deviceName || item.deviceId,
    floorId: item.floor ?? '',
    command: { type: 'modbus.write', ...item.command },
    reason: item.reason,
    impact: item.impact,
    evidence: [{ text: evidenceText(item.evidence), page: item.evidence.page }],
    audit: item.audit.map((a) => ({ ...a, detail: a.detail ?? null })),
    requestedAt: item.createdAt,
    expiresAt: item.expiresAt ?? null,
    ...state,
    decidedAt: state.status === 'pending' ? null : item.updatedAt,
    // 모르는 위험도는 "위험도 미정"으로 보인다(막지 않는다)
    risk: oneOf(RISK_LEVELS, item.risk) ? item.risk : null,
  };
}

/** E3 목록. blocked(막힌 명령)는 화면에 자리가 없어 쓰지 않는다 */
export function controlRequestsFromApi(list: Schema<'ControlList'>): ControlRequest[] {
  return list.items.map(controlRequestFromApi);
}
