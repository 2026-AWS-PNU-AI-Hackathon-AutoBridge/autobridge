import { describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import type { Schema } from '@/types/api';
import { notificationsFromApi } from '../model/tests';
import { notificationTarget, type Notification } from './notifications';

const base: Notification = {
  id: 'n1',
  at: '2026-11-21T05:20:00Z',
  kind: 'alarm',
  requestId: null,
  deviceId: null,
  jobId: null,
  linkScreen: null,
  message: '',
};

describe('알림(E5) → 갈 화면', () => {
  it('계약 E5 예시(linkScreen=control, 설비 있음): 그 설비의 대기 중 제안이 있으면 대기열로', () => {
    const [n] = notificationsFromApi(examples.public.E5.response as Schema<'NotificationList'>);
    if (!n) throw new Error('E5 예시가 비었습니다');
    expect(notificationTarget(n, (id) => (id === n.deviceId ? 'cr_1' : null))).toEqual({
      kind: 'queue',
      requestId: 'cr_1',
      label: '대기열',
    });
    // 대기 중 제안이 없으면 진단 · 제어 화면
    expect(notificationTarget(n)).toEqual({ kind: 'path', to: '/control', label: '진단 · 제어' });
  });

  it('작업 알림은 jobId로 작업 화면, linkScreen=review면 검토 화면', () => {
    expect(notificationTarget({ ...base, kind: 'job_done', jobId: 'job_1' })).toMatchObject({
      to: '/jobs/job_1',
    });
    expect(
      notificationTarget({ ...base, kind: 'job_done', jobId: 'job_1', linkScreen: 'review' }),
    ).toMatchObject({ to: '/jobs/job_1/review' });
  });

  it('설비만 있으면 BMS 설비 상세, 아무 칸도 없으면 링크 없음', () => {
    expect(notificationTarget({ ...base, deviceId: 'dev_1', linkScreen: 'bms' })).toMatchObject({
      to: '/bms?device=dev_1',
    });
    expect(notificationTarget(base)).toBeNull();
  });

  it('제어 알림: approval · control_approved · control_rejected를 제안 · 승인 · 거절로 읽는다', () => {
    const item = examples.public.E5.response.items[0];
    const items = ['approval', 'control_approved', 'control_rejected'].map((type, i) => ({
      ...item,
      notificationId: `ntf_${i}`,
      type,
      jobId: null,
      linkScreen: 'control',
    }));
    const parsed = notificationsFromApi({ items } as Schema<'NotificationList'>);
    expect(parsed.map((n) => n.kind)).toEqual(['proposed', 'approved', 'rejected']);
    // 거절 · 승인 알림도 그 설비의 대기 중 제안이 없으면 진단 · 제어 화면으로 간다
    expect(notificationTarget(parsed[2]!)).toEqual({
      kind: 'path',
      to: '/control',
      label: '진단 · 제어',
    });
    expect(() =>
      notificationsFromApi({
        items: [{ ...item, type: 'control_expired' as never }],
      }),
    ).toThrow();
  });
});
