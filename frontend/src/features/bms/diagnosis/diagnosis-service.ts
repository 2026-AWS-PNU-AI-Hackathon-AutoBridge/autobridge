// 진단 요청.
// 화면을 처음 열면 최근 리포트를 E2로 읽고(requestDiagnosis),
// "진단 요청 · 다시 진단 · 이상 설비 전체 진단"은 E6로 새 진단을 시작한다(startDiagnosis, 202).
// 진행 중인 진단 작업은 hooks/useDiagnosisPolling이 A5로 끝을 기다린 뒤 finishDiagnosis로 E2를 다시 읽는다.

import { getDeviceDiagnosis, postDiagnosisRequest } from '@/features/bms/api/bms';
import { ApiError } from '@/shared/api/errors';
import type { JobStatus } from '@/shared/lib/status';
import { diagnosisFromApi } from '../model/diagnosis';
import type { DiagnosisJob, DiagnosisResponse } from './diagnosis-types';

function isNoReport(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 404 &&
    error.code === 'NOT_FOUND' &&
    error.detail === 'Diagnosis not found'
  );
}

/** E2: 서버의 최근 진단 리포트(200). 기록이 없으면 204 */
export async function requestDiagnosis(
  deviceId: string,
  deviceName: string,
  signal?: AbortSignal,
): Promise<DiagnosisResponse> {
  let res: Awaited<ReturnType<typeof getDeviceDiagnosis>>;
  try {
    res = await getDeviceDiagnosis(deviceId, signal);
  } catch (error) {
    // 백엔드는 기록 없음을 404 NOT_FOUND "Diagnosis not found"로 준다. 설비 없음 404는 오류 그대로
    if (isNoReport(error)) return { httpStatus: 204, job: null };
    throw error;
  }
  // 204(본문 없음) = 진단 기록 없음. 화면은 "아직 진단하지 않았습니다" 상태를 그대로 둔다
  if (res.status === 204) return { httpStatus: 204, job: null };
  if (res.data == null) {
    throw new ApiError({
      kind: 'format',
      status: res.status,
      detail: 'E2 200 응답에 본문이 없음',
    });
  }
  return { httpStatus: 200, job: diagnosisFromApi(res.data, deviceName) };
}

/** 새 진단 시작: E6(202 → 진단 작업 번호). 결과는 useDiagnosisPolling이 A5 · E2로 채운다 */
export async function startDiagnosis(
  deviceId: string,
  deviceName: string,
): Promise<DiagnosisResponse> {
  const { jobId } = await postDiagnosisRequest(deviceId);
  return {
    httpStatus: 202,
    job: {
      jobId,
      deviceId,
      deviceName,
      requestedAt: Date.now(),
      completedAt: null,
      status: 'RUNNING',
      finding: null,
      proposals: {},
      error: null,
    },
  };
}

/**
 * 끝난 진단 작업(A5)을 결과로 바꾼다. done이면 E2를 다시 읽고,
 * 실패 · 사람 확인 필요면 FAILED로 끝낸다.
 */
export async function finishDiagnosis(
  job: DiagnosisJob,
  state: { status: JobStatus; updatedAt: string; error: string | null },
  signal?: AbortSignal,
): Promise<DiagnosisJob> {
  const endedAt = Date.parse(state.updatedAt);
  const completedAt = Number.isFinite(endedAt) ? endedAt : Date.now();
  if (state.status !== 'done') {
    return {
      ...job,
      status: 'FAILED',
      completedAt,
      error: state.error ?? `진단 작업이 ${state.status} 상태로 끝났습니다.`,
    };
  }
  const report = await requestDiagnosis(job.deviceId, job.deviceName, signal);
  if (!report.job) return { ...job, status: 'DONE', completedAt, finding: null };
  return {
    ...report.job,
    jobId: job.jobId,
    requestedAt: job.requestedAt,
    completedAt,
    reportOnly: false,
  };
}

/** 진단 화면 안내 문구 */
export function diagnosisPolicyText(): string {
  return '이상 설비의 원인과 제어 제안을 확인하세요. 처음에는 서버의 최근 진단 리포트를 보여 주고, 진단 요청을 누르면 운영 Agent가 새로 진단합니다. 제어 제안은 승인 대기에서 확인합니다.';
}
