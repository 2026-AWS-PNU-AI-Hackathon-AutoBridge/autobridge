// BMS 화면이 부르는 계약 API. 경로 · 쿼리 · 본문 · 응답 타입은 생성 타입(src/types/schema.d.ts)이 정한다.
// 응답을 화면 모델로 바꾸는 일은 model/ 폴더가, 조회 주기 · 캐시는 api/queries.ts(React Query)가 맡는다.
// 쓰기 요청은 모두 writeRequest로 보낸다(CSRF · 멱등 키 · 429/409 재시도를 한 방식으로).

import { client, request, requestWithStatus } from '@/shared/api/client';
import { writeRequest } from '@/shared/api/write';
import type { operations } from '@/types/schema';

/** C1 설비 목록. site가 없으면 모든 현장 */
export function getDevices(site?: string, signal?: AbortSignal) {
  return request((s) => client.GET('/v1/devices', { params: { query: { site } }, signal: s }), {
    signal,
  });
}

/** C2 설비 최신 값 */
export function getDevicePoints(deviceId: string, signal?: AbortSignal) {
  return request(
    (s) =>
      client.GET('/v1/devices/{deviceId}/points', { params: { path: { deviceId } }, signal: s }),
    { signal },
  );
}

/** C3 기록을 볼 수 있는 측정 항목 */
export type HistoryMetric = 'volt' | 'curr' | 'power_kw' | 'energy_kwh' | 'pf';
export type HistoryRange = '30s' | '30m' | '24h';

/** C3 그래프 기록 */
export function getDeviceHistory(
  deviceId: string,
  point: HistoryMetric,
  range: HistoryRange = '30m',
  signal?: AbortSignal,
) {
  return request(
    (s) =>
      client.GET('/v1/devices/{deviceId}/history', {
        params: { path: { deviceId }, query: { point, range } },
        signal: s,
      }),
    { signal },
  );
}

/** 가상 미터 통신 상태: 정상 · 응답 없음 · 값 0(빈 데이터) */
export type MeterComm = 'normal' | 'no_response' | 'no_data';

/**
 * C4 가상 미터 조작(시연용). 칸이 없거나 null이면 지금 값을 유지한다.
 * volt = 목표 전압, alarmBits = 30527번 칸 전체(0~65535), rampMs = 목표까지 걸리는 시간,
 * reset = 원래 값으로, comm = 통신 고장(reset이면 normal)
 */
export type TwinUpdate = {
  volt?: number | null;
  alarmBits?: number | null;
  rampMs?: number | null;
  reset?: boolean | null;
  comm?: MeterComm;
};
export function putTwin(deviceId: string, body: TwinUpdate, key?: string) {
  return writeRequest(
    (header, signal) =>
      client.PUT('/v1/twin/{deviceId}', { params: { path: { deviceId }, header }, body, signal }),
    { key },
  );
}

/** C7 가상 미터 지금 상태(가상 미터가 아니면 409) */
export function getTwin(deviceId: string, signal?: AbortSignal) {
  return request(
    (s) => client.GET('/v1/twin/{deviceId}', { params: { path: { deviceId } }, signal: s }),
    { signal },
  );
}

/** E6 새 진단 요청(202, 진단 작업 → A5로 진행 확인) */
export function postDiagnosisRequest(deviceId: string, prompt: string | null = null, key?: string) {
  return writeRequest(
    (header, signal) =>
      client.POST('/v1/devices/{deviceId}/diagnosis', {
        params: { path: { deviceId }, header },
        body: { prompt },
        signal,
      }),
    { key },
  );
}

/** E7 경보 확인(누가 · 언제 · 메모를 서버에 남긴다 → C1 alarmAck) */
export function postAlarmAck(deviceId: string, note: string | null = null, key?: string) {
  return writeRequest(
    (header, signal) =>
      client.POST('/v1/devices/{deviceId}/alarm-ack', {
        params: { path: { deviceId }, header },
        body: { note },
        signal,
      }),
    { key },
  );
}

/** 화면(가상 미터 시연)에서 쓰는 고장 이름 */
export type FaultType = 'WORD_ORDER' | 'ADDRESS_SHIFT' | 'SCALE' | 'GIGA_MISSING' | 'DATA_TYPE';

/** 계약 C5 FaultRequest.type */
export const FAULT_TYPE = {
  WORD_ORDER: 'word_swap',
  ADDRESS_SHIFT: 'address_shift',
  SCALE: 'scale',
  GIGA_MISSING: 'giga_missing',
  DATA_TYPE: 'type_mismatch',
} as const satisfies Record<FaultType, string>;

/** C5 고장 넣고 시험(202, jobId) */
export function postDeviceFault(deviceId: string, type: FaultType, key?: string) {
  return writeRequest(
    (header, signal) =>
      client.POST('/v1/devices/{deviceId}/faults', {
        params: { path: { deviceId }, header },
        body: { type: FAULT_TYPE[type] },
        signal,
      }),
    { key },
  );
}

/** E2 최근 진단 리포트. 200(리포트)과 204(기록 없음)를 가리려고 HTTP 상태도 돌려준다 */
export function getDeviceDiagnosis(deviceId: string, signal?: AbortSignal) {
  return requestWithStatus(
    (s) =>
      client.GET('/v1/devices/{deviceId}/diagnosis', {
        params: { path: { deviceId } },
        signal: s,
      }),
    { signal },
  );
}

/** E3 제어 제안 · 결과 · 감사 기록 */
export function getControlRequests(signal?: AbortSignal) {
  return request((s) => client.GET('/v1/control-requests', { params: { query: {} }, signal: s }), {
    signal,
  });
}

/** E4 승인 · 거절. note(≤500자)는 E3 audit[].detail에 남는다 */
export function postControlDecision(
  requestId: string,
  decision: 'approve' | 'reject',
  key: string,
  note: string | null = null,
) {
  return writeRequest(
    (header, signal) =>
      client.POST('/v1/control-requests/{requestId}/decision', {
        params: { path: { requestId }, header },
        body: note ? { decision, note: note.slice(0, 500) } : { decision },
        signal,
      }),
    { key },
  );
}

/** E5 알림 */
export function getNotifications(since?: string, signal?: AbortSignal) {
  return request(
    (s) => client.GET('/v1/notifications', { params: { query: { since } }, signal: s }),
    { signal },
  );
}

/** D1 시험 측정 숫자 */
export function getTestSummary(scope?: string, signal?: AbortSignal) {
  return request(
    (s) => client.GET('/v1/tests/summary', { params: { query: { scope } }, signal: s }),
    { signal },
  );
}

/** D2 정기 시험 · Agent 평가 */
export function getRegressionRuns(range?: '24h' | '7d', signal?: AbortSignal) {
  return request(
    (s) => client.GET('/v1/tests/regression', { params: { query: { range } }, signal: s }),
    { signal },
  );
}

/** A5 작업 진행 · 결과 */
export function getJob(jobId: string, signal?: AbortSignal) {
  return request(
    (s) => client.GET('/v1/jobs/{jobId}', { params: { path: { jobId } }, signal: s }),
    { signal },
  );
}

/** A6 Agent 수리 기록 */
export function getJobTrace(jobId: string, signal?: AbortSignal) {
  return request(
    (s) => client.GET('/v1/jobs/{jobId}/trace', { params: { path: { jobId } }, signal: s }),
    { signal },
  );
}

/** A7 작업 목록 */
export function getJobs(
  filter: NonNullable<operations['A7']['parameters']['query']> = {},
  signal?: AbortSignal,
) {
  return request((s) => client.GET('/v1/jobs', { params: { query: filter }, signal: s }), {
    signal,
  });
}
