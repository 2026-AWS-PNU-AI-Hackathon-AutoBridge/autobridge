/**
 * 계약 enum 값(상태 · 종류 · 위험도 · 역할)을 한곳에서 내보낸다.
 *
 * 타입은 계약 생성 타입(`src/types/schema.d.ts`, 계약 1.8.0부터 enum)에서 꺼낸다. 화면이 값을 하나씩
 * 돌아야 하는 곳(검사 · 표)을 위해 같은 값을 배열로도 둔다. 배열은 `exhaustive`로 생성 타입과 맞춰 두어,
 * 계약에 값이 늘거나 줄면 이 파일에서 타입 오류가 난다. 값의 뜻은 `docs/backend/data-model.md`의 상태 전이 표를 따른다.
 */
import type { components } from '@/types/schema';

type S = components['schemas'];

/** 작업(Job) 상태. A4 · A5 · A7 */
export type JobStatus = S['Job']['status'];
/** 작업 종류. A4 · A7 type */
export type JobType = S['Job']['type'];
/** 설비 상태. C1 DeviceList.items[].status */
export type ApiDeviceStatus = S['DeviceList']['items'][number]['status'];
/** 측정값 판정. C2 Reading.status(게이트웨이 판정). 설비 연결 상태는 C1 status가 알린다 */
export type ReadingStatus = S['Reading']['status'];
/** 제어 제안 상태. E3 ControlList.items[].status */
export type ControlStatus = S['ControlList']['items'][number]['status'];
/** 제어 제안 위험도. E3 risk */
export type RiskLevel = S['ControlList']['items'][number]['risk'];
/** 알림 종류. E5 NotificationList.items[].type */
export type NotificationType = S['NotificationList']['items'][number]['type'];
/** 사용자 역할. G1 Me.role. 관리자 전용 API: B3 · E4 · F4 */
export type Role = S['Me']['role'];

/**
 * 생성 타입 T의 값을 빠짐없이 담은 배열만 받는다. 빠진 값이 있으면 인자 타입이 `never`가 되어 컴파일 오류가 난다.
 */
function exhaustive<T extends string>() {
  return <const A extends readonly T[]>(values: [T] extends [A[number]] ? A : never) => values;
}

export const JOB_STATUSES = exhaustive<JobStatus>()([
  'queued',
  'running',
  'repairing',
  'review',
  'needs_human',
  'approved',
  'done',
  'failed',
]);
export const JOB_TYPES = exhaustive<JobType>()(['integration', 'chat', 'diagnosis', 'fault_test']);
export const DEVICE_STATUSES = exhaustive<ApiDeviceStatus>()([
  'online',
  'delayed',
  'alarm',
  'offline',
]);
export const READING_STATUSES = exhaustive<ReadingStatus>()(['ok', 'out_of_range']);
export const CONTROL_STATUSES = exhaustive<ControlStatus>()([
  'pending',
  'approved',
  'executing',
  'done',
  'failed',
  'rejected',
]);
export const RISK_LEVELS = exhaustive<RiskLevel>()(['low', 'medium', 'high']);
export const NOTIFICATION_TYPES = exhaustive<NotificationType>()([
  'alarm',
  'approval',
  'job_done',
  'job_failed',
  'control_approved',
  'control_rejected',
]);

/** 아직 끝나지 않은 작업 상태. 이 상태면 진행을 계속 조회한다 */
export const ACTIVE_JOB_STATUSES = [
  'queued',
  'running',
  'repairing',
] as const satisfies readonly JobStatus[];

/** 더 진행되지 않는 작업 상태(검토 대기 포함). 이 상태면 진행 조회를 멈춘다 */
export const TERMINAL_JOB_STATUSES = [
  'review',
  'needs_human',
  'approved',
  'done',
  'failed',
] as const satisfies readonly JobStatus[];

export function isJobStatus(value: string): value is JobStatus {
  return (JOB_STATUSES as readonly string[]).includes(value);
}

export function isActiveJob(status: string): boolean {
  return (ACTIVE_JOB_STATUSES as readonly string[]).includes(status);
}

export function isTerminalJob(status: string): boolean {
  return (TERMINAL_JOB_STATUSES as readonly string[]).includes(status);
}

/**
 * 배열 상수에 든 값인지 확인한다. 계약 타입이 enum이어도 실행 중에는 서버가 모르는 값을 보낼 수 있으므로,
 * 화면 모델로 바꾸는 곳(`features/bms/model`)은 이것으로 한 번 더 확인하고 모르는 값은 형식 오류로 다룬다.
 */
export function oneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}
