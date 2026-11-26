import { useSyncExternalStore } from 'react';
import { testRunner } from '../testing/test-runner';

/** 시험 측정 실행 상태 구독 */
export function useTestRuns() {
  return useSyncExternalStore(testRunner.subscribe, testRunner.getState, testRunner.getState);
}
