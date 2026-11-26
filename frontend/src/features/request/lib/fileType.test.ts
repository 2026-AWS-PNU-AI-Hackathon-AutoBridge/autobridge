import { describe, expect, it } from 'vitest';
import {
  FILE_RULE_MESSAGE,
  MAX_UPLOAD_BYTES,
  fileProblem,
  manualMime,
  typeMatches,
} from './fileType';

describe('매뉴얼 파일 형식 검사', () => {
  it('확장자로 MIME을 정한다(대소문자 무관)', () => {
    expect(manualMime('a.PDF')).toBe('application/pdf');
    expect(manualMime('points.csv')).toBe('text/csv');
    expect(manualMime('m.xlsx')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(manualMime('m.docx')).toBeNull();
    expect(manualMime('noext')).toBeNull();
  });

  it('크기 · 확장자가 맞지 않으면 이유를 돌려준다', () => {
    expect(fileProblem({ name: 'a.pdf', size: 10 })).toBeNull();
    expect(fileProblem({ name: 'a.pdf', size: 0 })).toBe(FILE_RULE_MESSAGE);
    expect(fileProblem({ name: 'a.pdf', size: MAX_UPLOAD_BYTES + 1 })).toBe(FILE_RULE_MESSAGE);
    expect(fileProblem({ name: 'a.docx', size: 10 })).toBe(FILE_RULE_MESSAGE);
    // 음성 녹음은 확장자를 보지 않는다
    expect(fileProblem({ name: 'request.webm', size: 10 }, true)).toBeNull();
  });

  it('브라우저가 알린 종류가 다르면 막고, 모르는 종류 · Windows CSV는 받는다', () => {
    expect(typeMatches('', 'application/pdf')).toBe(true);
    expect(typeMatches('application/octet-stream', 'application/pdf')).toBe(true);
    expect(typeMatches('application/pdf', 'application/pdf')).toBe(true);
    expect(typeMatches('application/vnd.ms-excel', 'text/csv')).toBe(true);
    expect(typeMatches('image/png', 'application/pdf')).toBe(false);
    expect(typeMatches('application/vnd.ms-excel', 'application/pdf')).toBe(false);
  });
});
