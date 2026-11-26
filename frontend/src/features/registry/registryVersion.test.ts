import { describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import { pickVersion, versionSummary } from './registryVersion';

const F2 = examples.public.F2.response;
const v = (version: number, pointsCount: number) => ({
  version,
  createdAt: '2026-11-21T05:01:30Z',
  createdBy: 'admin',
  reason: 'approved',
  pointsCount,
});

describe('등록부 "확인할 버전"', () => {
  it('고른 버전의 메타(만든 날 · 작성자 · 이유 · 포인트 수)를 보여 준다', () => {
    const text = versionSummary(pickVersion([v(1, 20), v(2, 24)], 1)!);
    expect(text).toMatch(/^v1 · 만든 날 .+ · 작성 admin · 이유 승인 완료 · 포인트 20개$/);
  });

  it('고른 버전이 목록에 없으면 가장 최근 버전, 목록이 비면 null', () => {
    expect(pickVersion([v(1, 20), v(3, 24), v(2, 22)], 9)?.version).toBe(3);
    expect(pickVersion([], 1)).toBeNull();
  });

  it('계약 F2 예시의 버전도 그대로 읽는다', () => {
    const picked = pickVersion(F2.versions, 1)!;
    expect(versionSummary(picked)).toContain(`포인트 ${picked.pointsCount}개`);
  });
});
