// 진단 계약 응답 → 화면 모델: E2 최근 진단 리포트.

import type { Schema } from '@/types/api';
import type { DiagnosisJob, Recommendation } from '../diagnosis/diagnosis-types';
import { epochMs } from './check';

const ALARM_NAME = { pf: '역률', freq: '주파수', thd: '고조파' } as const;
type AlarmKey = keyof typeof ALARM_NAME;

/** 근거 한 줄: "p.13 16행 · 원문" */
function evidenceText(e: Schema<'Diagnosis'>['evidence'][number]): string {
  const place = [`p.${e.page}`, e.row === null ? '' : `${e.row}행`].filter(Boolean).join(' ');
  return `${place} · ${e.text}`;
}

/**
 * E2 최근 진단 리포트(200) → 끝난 진단 작업. 계약은 작업 번호 없이 결과를 바로 준다.
 * 작업 번호가 없어 화면 안 식별자(설비 ID@생성 시각)를 jobId 칸에 두고 표시하지 않는다(reportOnly).
 * E6로 새 진단을 돌린 뒤 읽었으면 호출한 쪽이 jobId를 E6 작업 번호로 바꾼다.
 * 권고에 controlRequestId가 있으면 제어 제안(E3)으로 잇고, 없으면 점검 권고다.
 * suggestedRequestId가 권고에 없으면 "운영 Agent 제어 제안" 권고로 하나 더한다.
 */
export function diagnosisFromApi(report: Schema<'Diagnosis'>, deviceName: string): DiagnosisJob {
  const { deviceId, createdAt } = report;
  const at = epochMs(createdAt, '진단 리포트(E2) createdAt');
  const alarms = (Object.keys(ALARM_NAME) as AlarmKey[]).filter((k) => report.alarms[k]);
  const causes = report.causes ?? [];
  const proposals: DiagnosisJob['proposals'] = {};
  const recommendations: Recommendation[] = (report.recommendations ?? []).map((rec, i) => {
    const id = `rec-${i + 1}`;
    if (!rec.controlRequestId)
      return { id, type: 'inspection', text: rec.action, reason: rec.reason };
    proposals[id] = { requestId: rec.controlRequestId };
    return {
      id,
      type: 'control',
      text: rec.action,
      reason: rec.reason,
      targetDeviceId: deviceId,
      targetDeviceName: deviceName,
      command: null,
    };
  });
  const suggested = report.suggestedRequestId;
  if (
    suggested &&
    !Object.values(proposals).some((p) => 'requestId' in p && p.requestId === suggested)
  ) {
    proposals.suggested = { requestId: suggested };
    recommendations.push({
      id: 'suggested',
      type: 'control',
      text: '운영 Agent 제어 제안',
      targetDeviceId: deviceId,
      targetDeviceName: deviceName,
      command: null,
    });
  }
  const { finding } = report;
  const found =
    finding.length > 0 || alarms.length > 0 || causes.length > 0 || recommendations.length > 0;
  return {
    jobId: `${deviceId}@${createdAt}`,
    deviceId,
    deviceName,
    requestedAt: at,
    completedAt: at,
    status: 'DONE',
    finding: found
      ? {
          id: `${deviceId}:diagnosis`,
          deviceId,
          deviceName,
          floorId: '',
          location: '',
          severity: 'warning',
          title: finding || alarms.map((k) => `${ALARM_NAME[k]} 경보`).join(' · ') || '진단 결과',
          evidence: [
            ...(finding ? [finding] : []),
            ...alarms.map((k) => `${ALARM_NAME[k]} 경보 켜짐`),
            ...report.evidence.map(evidenceText),
          ],
          causes,
          recommendations,
          injected: false,
        }
      : null,
    proposals,
    error: null,
    reportOnly: true,
    reportAt: at,
  };
}
