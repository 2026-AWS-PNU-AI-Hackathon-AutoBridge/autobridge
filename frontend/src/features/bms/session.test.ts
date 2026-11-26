import { describe, expect, it } from 'vitest';
import { auditStore, UNKNOWN_ACTOR } from './audit/audit-store';
import { diagnosisStore } from './diagnosis/diagnosis-store';
import { resetSession } from './session';
import { simStore } from './simulation/sim-store';

describe('화면 기록', () => {
  it('감사 기록의 행위자는 로그인한 사용자다', () => {
    auditStore.setActor('김운영 (ops@example.com)');
    auditStore.record({ category: '경보', action: '경보 확인', target: 'PM-01', detail: '' });
    expect(auditStore.getEntries()[0].actor).toBe('김운영 (ops@example.com)');
    auditStore.setActor(null);
    auditStore.record({ category: '경보', action: '경보 확인', target: 'PM-01', detail: '' });
    expect(auditStore.getEntries()[0].actor).toBe(UNKNOWN_ACTOR);
  });

  it('로그아웃하면 감사 · 진단 · 시연 기록을 모두 비운다', () => {
    auditStore.setActor('김운영');
    auditStore.record({ category: '진단', action: '진단 요청', target: 'PM-01', detail: '' });
    simStore.addFault({
      jobId: 'job_1',
      deviceId: 'dev_1',
      deviceName: 'PM-01',
      type: 'SCALE',
      startedAt: 0,
      finishedAt: null,
      status: 'RUNNING',
      resultText: null,
    });
    diagnosisStore.setAction(
      'job_1/rec_1',
      { kind: 'done', note: '', at: 0 },
      { action: '권고 처리', target: 'PM-01', detail: '' },
    );
    resetSession();
    expect(auditStore.getEntries()).toEqual([]);
    expect(simStore.getState().jobs).toEqual([]);
    expect(diagnosisStore.getState().actions.size).toBe(0);
    auditStore.record({ category: '진단', action: '진단 요청', target: 'PM-01', detail: '' });
    expect(auditStore.getEntries()[0].actor).toBe(UNKNOWN_ACTOR);
  });
});
