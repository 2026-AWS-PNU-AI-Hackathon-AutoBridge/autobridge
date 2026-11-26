import type { UseQueryResult } from '@tanstack/react-query';
import { useState } from 'react';
import { describeApiError } from '@/shared/api/errors';
import type { ConnectionState } from '../dashboard-types';
import type { ReadingsResult } from '../api/queries';

type Seen = { dataAt: number; errorAt: number; failures: number };

/**
 * 관제 상태 줄의 연결 상태를 쿼리 상태에서 만든다.
 * - 설비 목록(C1)이 연속으로 실패한 횟수를 센다(성공하면 0). 3번 넘게 실패했거나 한 번도 성공하지 못했으면 "연결 실패"
 * - 1~2번 실패했거나 측정값(C2) 조회가 실패하고 있으면 "응답 지연"
 * - 아직 한 번도 받지 못했고 실패도 없으면 "연결 확인 중"
 */
export function useConnection(
  devices: Pick<UseQueryResult, 'dataUpdatedAt' | 'errorUpdatedAt' | 'error'>,
  readings: readonly ReadingsResult[],
): {
  connection: ConnectionState;
  lastSuccessAt: string | null;
  lastError: string | null;
  failures: number;
} {
  const [seen, setSeen] = useState<Seen>({ dataAt: 0, errorAt: 0, failures: 0 });
  // 새 응답이 올 때마다(받은 시각이 바뀐 렌더에서) 연속 실패 횟수를 고친다
  if (devices.dataUpdatedAt !== seen.dataAt || devices.errorUpdatedAt !== seen.errorAt) {
    const newError = devices.errorUpdatedAt !== seen.errorAt && devices.errorUpdatedAt > 0;
    const newData = devices.dataUpdatedAt !== seen.dataAt;
    const failures =
      newError && devices.errorUpdatedAt >= devices.dataUpdatedAt
        ? seen.failures + 1
        : newData
          ? 0
          : seen.failures;
    setSeen({ dataAt: devices.dataUpdatedAt, errorAt: devices.errorUpdatedAt, failures });
  }

  const lastSuccessAt = devices.dataUpdatedAt
    ? new Date(devices.dataUpdatedAt).toISOString()
    : null;
  // 측정값 조회가 지금 실패 중인지(값을 받은 뒤의 오류 포함): 가장 늦은 오류가 가장 늦은 값보다 뒤면 실패 중
  const failingReading = readings.find((r) => r.lastError && r.lastErrorAt > r.updatedAt);
  const lastError =
    seen.failures > 0 && devices.error
      ? describeApiError(devices.error)
      : failingReading?.lastError
        ? describeApiError(failingReading.lastError)
        : null;
  const failures = seen.failures;
  const connection: ConnectionState =
    failures >= 3 || (failures > 0 && lastSuccessAt === null)
      ? 'error'
      : failures > 0 || failingReading
        ? 'stale'
        : lastSuccessAt === null
          ? 'checking'
          : 'ok';
  return { connection, lastSuccessAt, lastError, failures };
}
