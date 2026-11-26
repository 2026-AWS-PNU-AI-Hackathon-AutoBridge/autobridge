import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, currentLabel, documentTitle, screenName } from './nav';

const active = (p: string) => NAV_ITEMS.filter((i) => i.match(p)).map((i) => i.to);

describe('integrated sidebar menu', () => {
  it('marks exactly one menu for each route', () => {
    expect(active('/')).toEqual(['/']);
    expect(active('/request')).toEqual(['/request']);
    expect(active('/jobs/job_1')).toEqual(['/jobs']);
    expect(active('/jobs/job_1/review')).toEqual(['/review']);
    expect(active('/review')).toEqual(['/review']);
    expect(active('/bms')).toEqual(['/bms']);
    expect(active('/agent/job_1')).toEqual(['/agent']);
    expect(active('/registry/prof_1')).toEqual(['/registry']);
    expect(active('/records')).toEqual(['/records']);
  });
  it('labels the header location', () => {
    expect(currentLabel('/control')).toBe('진단 · 제어');
    expect(currentLabel('/unknown')).toBe('페이지를 찾을 수 없음');
  });
  it('gives every route a distinct document title', () => {
    const titles: Record<string, string> = {
      '/': '운영 대시보드',
      '/login': '로그인',
      '/privacy': '개인정보처리방침',
      '/bms': 'BMS 현황',
      '/control': '진단 · 제어',
      '/tests': '시험 측정',
      '/agent': 'Agent 기록',
      '/agent/job_1': 'Agent 기록 상세',
      '/records': '검사 기록',
      '/request': '연동 요청',
      '/jobs': '처리 진행',
      '/jobs/job_1': '작업 진행 상세',
      '/jobs/job_1/review': '검토 · 승인',
      '/jobs/job_1/complete': '연동 완료 · 위치 지정',
      '/review': '검토 · 승인',
      '/registry': '설비 등록부',
      '/registry/prof_1': '설비 등록부 상세',
      '/nope': '페이지를 찾을 수 없음',
    };
    for (const [path, name] of Object.entries(titles)) expect(screenName(path)).toBe(name);
    expect(documentTitle('/jobs')).toBe('처리 진행 · AutoBridge');
  });
});
