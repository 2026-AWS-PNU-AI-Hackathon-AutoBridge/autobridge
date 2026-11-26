// 로그아웃 · 세션 만료 때 비울 화면 기록. 모두 이 탭의 메모리에만 있다.
import { auditStore } from './audit/audit-store';
import { diagnosisStore } from './diagnosis/diagnosis-store';
import { simStore } from './simulation/sim-store';
import { testRunner } from './testing/test-runner';

export function resetSession(): void {
  testRunner.reset();
  simStore.reset();
  diagnosisStore.reset();
  auditStore.reset();
}
