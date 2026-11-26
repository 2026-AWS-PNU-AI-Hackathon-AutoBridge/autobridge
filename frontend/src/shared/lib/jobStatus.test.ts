import { expect, it } from 'vitest';
import { JOB_STATUSES } from './status';
import { isTerminal, jobErrorTitle } from './jobStatus';

it('계약의 끝난 상태에서만 진행 조회를 멈춘다', () => {
  for (const s of ['review', 'approved', 'done', 'failed', 'needs_human'])
    expect(isTerminal(s)).toBe(true);
  for (const s of ['queued', 'running', 'repairing']) expect(isTerminal(s)).toBe(false);
  // 계약에 없는 상태는 끝난 것으로 보지 않는다
  expect(isTerminal('cancelled')).toBe(false);
  expect(JOB_STATUSES).toHaveLength(8);
});

it('작업 오류에서 제목만 꺼낸다', () => {
  expect(jobErrorTitle({ title: '문서를 읽지 못했습니다' })).toBe('문서를 읽지 못했습니다');
  expect(jobErrorTitle({ title: '' })).toBeNull();
  expect(jobErrorTitle('x')).toBeNull();
  expect(jobErrorTitle(null)).toBeNull();
});
