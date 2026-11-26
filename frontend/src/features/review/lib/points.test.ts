import { describe, expect, it } from 'vitest';
import { makePoints, sample } from '@tests/msw/handlers';
import type { Job } from '@/types/api';
import {
  changesFromForm,
  reviewBadge,
  scaleOf,
  selectedPoint,
  siteChecksOf,
  tabIndex,
  visiblePoints,
} from './points';

describe('검토 화면 규칙', () => {
  it('주소의 탭 번호가 이상하면 첫 탭', () => {
    expect(tabIndex('2')).toBe(2);
    for (const v of ['abc', '9', '-1', '1.5', null]) expect(tabIndex(v)).toBe(0);
  });

  it('필터와 검색어로 포인트를 거른다', () => {
    const points = makePoints();
    expect(visiblePoints(points, 'all', '')).toHaveLength(6);
    expect(visiblePoints(points, 'review', '').map((p) => p.pointId)).toEqual([
      'power_active_total',
      'energy_active_import',
    ]);
    expect(visiblePoints(points, 'recommended', '')).toHaveLength(2);
    expect(visiblePoints(points, 'all', '30001').map((p) => p.pointId)).toEqual(['volt_avg']);
    expect(visiblePoints(points, 'all', '없음')).toEqual([]);
  });

  it('검토 상태 배지', () => {
    const [high, , review] = makePoints();
    expect(reviewBadge(high!)).toEqual({ status: 'ok', label: '확실' });
    expect(reviewBadge(review!)).toEqual({ status: 'review', label: '확인 필요' });
    expect(reviewBadge({ ...review!, reviewStatus: 'edited' }).label).toBe('사람 수정');
    expect(reviewBadge({ ...review!, reviewStatus: 'agent_edited' }).label).toBe('Agent 수정');
    expect(reviewBadge({ ...review!, reviewStatus: 'ok' }).label).toBe('항목 승인 완료');
  });

  it('주소의 포인트를 고르고, 없으면 첫 포인트', () => {
    const job = { ...sample<Job>('A5.res'), type: 'integration' as const, points: makePoints() };
    expect(selectedPoint(job, 'freq')?.pointId).toBe('freq');
    expect(selectedPoint(job, 'nope')?.pointId).toBe('volt_avg');
    expect(selectedPoint({ ...job, type: 'chat' as const }, 'freq')).toBeUndefined();
  });

  it('수정 폼 → B2 changes, 모르는 두 칸 순서는 비운다', () => {
    const form = new FormData();
    form.set('unit', 'kW');
    form.set('scale', '0.01');
    form.set('wordOrder', 'CDAB');
    expect(changesFromForm(form)).toEqual({
      unit: 'kW',
      scale: 0.01,
      wordOrder: 'CDAB',
      choice: null,
    });
    form.set('wordOrder', 'XYZ');
    expect(changesFromForm(form).wordOrder).toBeNull();
    expect(scaleOf('raw * 0.001')).toBe(0.001);
    expect(scaleOf('raw')).toBe(1);
  });

  it('승인 뒤에는 서버에 남은 체크를 그대로 보인다', () => {
    const job = { ...sample<Job>('A5.res'), siteChecks: null };
    expect(siteChecksOf(job, ['giga']).map((c) => c.checked)).toEqual([false, true, false]);
    const saved = { ...job, siteChecks: [{ id: 'swap', label: 'SWAP', checked: true }] };
    expect(siteChecksOf(saved, [])).toEqual([{ id: 'swap', label: 'SWAP', checked: true }]);
  });
});
