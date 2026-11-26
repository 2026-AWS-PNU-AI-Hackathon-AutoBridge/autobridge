import { describe, expect, it } from 'vitest';
import { chatFailureText, parseChatResult } from './parseChatResult';

describe('대화 결과 해석', () => {
  it('계약 모양이면 그대로 돌려준다', () => {
    const result = {
      answer: '정상입니다.',
      evidence: [{ page: 3, row: null, text: '전압' }],
      agent: 'chat',
      createdRequestId: null,
    };
    expect(parseChatResult(result)).toEqual(result);
  });

  it('근거가 없거나 모양이 달라도 화면이 깨지지 않게 빈 근거로 둔다', () => {
    expect(parseChatResult({ answer: '답' })?.evidence).toEqual([]);
    expect(parseChatResult({ answer: '답', evidence: [{ page: '3' }, null] })?.evidence).toEqual(
      [],
    );
  });

  it('답이 없으면 null', () => {
    expect(parseChatResult(null)).toBeNull();
    expect(parseChatResult({ evidence: [] })).toBeNull();
    expect(parseChatResult('문자열')).toBeNull();
  });
});

describe('대화 실패 문장', () => {
  it('결과 모양이 틀리면 형식 문제로 알린다', () => {
    expect(chatFailureText({ x: 1 }, null)).toContain('형식');
  });
  it('오류 코드를 보이고 AI 서비스 문제면 잠시 뒤 다시 하라고 한다', () => {
    const text = chatFailureText(null, { code: 'ThrottlingException', message: '...' });
    expect(text).toContain('ThrottlingException');
    expect(text).toContain('잠시 뒤');
    const other = chatFailureText(null, { code: 'ValueError' });
    expect(other).toContain('ValueError');
    expect(other).not.toContain('잠시 뒤');
  });
  it('코드가 없으면 다시 보내라고만 한다', () => {
    expect(chatFailureText(null, null)).toBe(
      '답변을 완료하지 못했습니다. 질문을 다시 보내 주세요.',
    );
  });
});
