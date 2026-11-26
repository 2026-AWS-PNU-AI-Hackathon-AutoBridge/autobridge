// 진단 타입. 계약 E2(최근 진단 리포트) · E6(새 진단, 202 → A5로 끝을 기다림) 기준.
// 서버는 AI(Bedrock)가 문서 근거·현재 알람·허용 명령(allowed_controls) 안에서 진단하고 제어 제안을 만든다.

import type { ControlCommand } from '../control/control-types';
import type { DeviceStatus } from '../types';

export type Recommendation =
  | { id: string; type: 'inspection'; text: string; reason?: string }
  | {
      id: string;
      type: 'control';
      text: string;
      /** 권고 이유(계약 E2 recommendations[].reason) */
      reason?: string;
      targetDeviceId: string;
      targetDeviceName: string;
      /** E2는 제안 번호(controlRequestId)만 주고 명령은 E3에 있다 — 화면은 null로 둔다 */
      command: ControlCommand | null;
    };

export type Finding = {
  /** 설비 id + 상태 */
  id: string;
  deviceId: string;
  deviceName: string;
  floorId: string;
  location: string;
  severity: Exclude<DeviceStatus, 'normal'>;
  title: string;
  /** 관측한 사실(값·상태). 추정을 섞지 않는다. */
  evidence: string[];
  /** 가능한 원인(추정) */
  causes: string[];
  recommendations: Recommendation[];
  /** 시연 주입 중인 설비 */
  injected: boolean;
};

/** 진단 작업: E6(새 진단, 202) → A5로 끝을 기다림 → E2로 결과 */
export type DiagnosisJob = {
  jobId: string;
  deviceId: string;
  deviceName: string;
  requestedAt: number;
  completedAt: number | null;
  status: 'RUNNING' | 'DONE' | 'FAILED';
  /** null = 이상 근거 없음 */
  finding: Finding | null;
  /** 진단이 자동으로 만든 제어 제안: 권고 id → 제안 id 또는 생성 실패 사유 */
  proposals: Record<string, { requestId: string } | { error: string }>;
  error: string | null;
  /** true = E6 없이 읽은 최근 E2 리포트. 서버 작업 번호가 없어 jobId는 화면 안 식별자일 뿐이다(표시하지 않음) */
  reportOnly?: boolean;
  /** E2 리포트 생성 시각(ms). E6 작업이 끝나 다시 읽은 리포트가 요청보다 오래됐는지 볼 때 쓴다 */
  reportAt?: number;
};

/** E2 응답: 최근 리포트(200) 또는 새 작업(202, E6). 204 = 진단 기록 없음 */
export type DiagnosisResponse =
  { httpStatus: 200 | 202; job: DiagnosisJob } | { httpStatus: 204; job: null };

/**
 * 점검 권고 처리 상태. key = "작업ID/권고ID".
 * server = 서버에 남긴 곳(실제: E7 경보 확인 메모), null이면 이 화면 감사 기록에만 있음 · serverError = 서버 저장 실패 이유
 */
export type RecommendationAction = {
  kind: 'done' | 'dismissed';
  note: string;
  at: number;
  server?: 'E7' | null;
  serverError?: string | null;
};
