import { describe, expect, it } from 'vitest';
import { diagnosisPolicyText } from '../diagnosis/diagnosis-service';
import { HISTORY_NOTE } from './DeviceDetail';

describe('문구 정리', () => {
  it('진단 안내는 서버의 최근 리포트와 새 진단을 말하고, 내부 API ID · 화면 캐시 규칙은 말하지 않는다', () => {
    expect(diagnosisPolicyText()).not.toMatch(/60초|10분/);
    expect(diagnosisPolicyText()).toMatch(/최근 진단 리포트/);
    expect(diagnosisPolicyText()).not.toMatch(/\b[A-G]\d\b/);
  });

  it('설비 상세 그래프 안내: 최근 30분 기록을 쓴다고 말한다', () => {
    expect(HISTORY_NOTE).toMatch(/최근 30분 기록/);
    expect(HISTORY_NOTE).not.toMatch(/\b[A-G]\d\b|아직 연결되지/);
  });
});
